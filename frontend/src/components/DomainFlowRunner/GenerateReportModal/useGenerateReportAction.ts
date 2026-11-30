import { Flow } from "@/types/flow-types";
import { ApiData, SessionCache } from "@/types/session-types";
import { useGenerateReportMutation, useLazyGetTransactionDataQuery } from "@store/api";
import { TRACKED_TAGS } from "@components/DomainFlowRunner/constants";
import type {
    FlowCategorySummary,
    FlowSummary,
} from "@/types/apiShared/userProfile/userProfile.types";

export type GenerateReportOutcome =
    | { status: "no-reportable-flows" }
    | { status: "html"; html: string }
    | { status: "ack" }
    | { status: "nack" }
    | { status: "error" };

/** Flows that actually ran, tagged REPORTABLE — the only ones worth reporting on. */
export const getCompletedReportableFlows = (
    flows: Flow[],
    cacheSessionData: SessionCache | null
): Flow[] => {
    if (!cacheSessionData?.flowMap) return [];
    return flows.filter((flow) => {
        const isCompleted =
            flow.id in cacheSessionData.flowMap && cacheSessionData.flowMap[flow.id] !== null;
        const hasReportableTag = flow.tags?.includes("REPORTABLE") ?? false;
        return isCompleted && hasReportableTag;
    });
};

/**
 * Builds and sends the exact Generate Report request — shared by the manual
 * "Generate Report" modal and the automatic trigger (once every MANDATORY flow
 * has finished running), so both ever build this payload one single way.
 */
export const useGenerateReportAction = () => {
    const [triggerGetTransactionData] = useLazyGetTransactionDataQuery();
    const [generateReport] = useGenerateReportMutation();

    const generate = async (
        flows: Flow[],
        cacheSessionData: SessionCache,
        subUrl: string,
        sessionId: string,
        userId?: string
    ): Promise<GenerateReportOutcome> => {
        if (getCompletedReportableFlows(flows, cacheSessionData).length === 0) {
            return { status: "no-reportable-flows" };
        }

        try {
            const body: Record<string, string[]> = {};
            for (const flow in cacheSessionData.flowMap) {
                const transactionId = cacheSessionData.flowMap[flow];
                if (!transactionId) continue;
                const result = await triggerGetTransactionData({
                    transactionId,
                    subscriberUrl: subUrl,
                });
                const transData = result.data as { apiList?: ApiData[] } | undefined;
                if (!transData) continue;
                body[flow] = (transData.apiList || []).map((data) => data.payloadId);
            }

            const flowSummary: FlowSummary = {};
            for (const tag of TRACKED_TAGS) {
                const flowsWithTag = flows.filter((f) => f.tags?.includes(tag));
                if (flowsWithTag.length === 0) continue;
                const completedWithTag = flowsWithTag.filter(
                    (f) =>
                        f.id in cacheSessionData.flowMap && cacheSessionData.flowMap[f.id] !== null
                );
                flowSummary[tag] = {
                    total: flowsWithTag.length,
                    completed: completedWithTag.length,
                } satisfies FlowCategorySummary;
            }

            const response = await generateReport({
                sessionId,
                userId,
                body,
                flowSummary: flowSummary as Record<string, { total: number; completed: number }>,
            }).unwrap();

            if (response?.data?.html) {
                return { status: "html", html: response.data.html };
            }
            if (response?.data?.message?.ack?.status === "ACK") {
                return { status: "ack" };
            }
            if (response?.data?.message?.ack?.status === "NACK") {
                return { status: "nack" };
            }
            return { status: "error" };
        } catch (error) {
            console.error(error);
            return { status: "error" };
        }
    };

    return { generate };
};
