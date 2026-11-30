import { useState } from "react";
import { toast } from "sonner";

import { Flow } from "@/types/flow-types";
import { SessionCache } from "@/types/session-types";
import { CheckCircleIcon, ExclamationCircleIcon } from "@heroicons/react/20/solid";
import { Button } from "@components/Shadcn/Button";
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@components/Shadcn/Dialog";
import LoadingOverlay from "@components/Shadcn/LoadingOverlay";
import {
    FLOW_DIALOG_OVERLAY_CLASS,
    REPORT_POLL_DELAY_MS,
} from "@components/DomainFlowRunner/constants";
import { useAuth } from "@hooks/useAuth";
import {
    getCompletedReportableFlows,
    useGenerateReportAction,
} from "@components/DomainFlowRunner/GenerateReportModal/useGenerateReportAction";

interface IGenerateReportModalProps {
    flows: Flow[];
    subUrl: string;
    sessionId: string;
    cacheSessionData: SessionCache | null;
    open: boolean;
    onClose: () => void;
    startPolling: () => void;
    setGotReport: (gotReport: boolean) => void;
}

const GenerateReportModal = ({
    flows,
    subUrl,
    sessionId,
    cacheSessionData,
    open,
    onClose,
    startPolling,
    setGotReport,
}: IGenerateReportModalProps) => {
    const { user } = useAuth();
    const [loading, setLoading] = useState(false);
    const { generate } = useGenerateReportAction();

    const completedReportableFlows = getCompletedReportableFlows(flows, cacheSessionData);

    const generateReportHandler = async () => {
        if (completedReportableFlows?.length == 0) {
            toast.error("No completed reportable flows ready for report generation");
            onClose();
            return;
        }
        if (!cacheSessionData) {
            toast.error("Error while generating report");
            return;
        }

        setLoading(true);
        const outcome = await generate(flows, cacheSessionData, subUrl, sessionId, user?.username);
        setLoading(false);

        switch (outcome.status) {
            case "html": {
                toast.info("Report Generated");
                const blob = new Blob([outcome.html], { type: "text/html" });
                const url = URL.createObjectURL(blob);
                window.open(url, "_blank");
                setTimeout(() => {
                    URL.revokeObjectURL(url);
                    onClose();
                }, 5000);
                break;
            }
            case "ack":
                toast.info("Generating report. It can take upto 90 sec. Please wait...");
                setGotReport(false);
                setTimeout(() => {
                    startPolling();
                }, REPORT_POLL_DELAY_MS);
                onClose();
                break;
            case "nack":
            case "no-reportable-flows":
                toast.error("Error while generating report");
                onClose();
                break;
            case "error":
                toast.error("Error while generating report");
                break;
        }
    };

    return (
        <>
            {loading && <LoadingOverlay />}
            <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
                <DialogContent
                    overlayClassName={FLOW_DIALOG_OVERLAY_CLASS}
                    className="max-w-xl gap-0 rounded-lg p-6"
                >
                    <DialogHeader className="mb-6">
                        <DialogTitle className="text-xl font-semibold text-gray-900">
                            Generate Report
                        </DialogTitle>
                    </DialogHeader>

                    {completedReportableFlows.length > 0 ? (
                        <div className="mb-6 rounded-lg border border-green-200 bg-linear-to-br from-green-50 to-emerald-50 p-5 shadow-xs">
                            <div className="flex items-start gap-3">
                                <div className="mt-0.5 shrink-0">
                                    <div className="rounded-full bg-green-100 p-1.5">
                                        <CheckCircleIcon
                                            aria-hidden="true"
                                            className="size-5 text-green-600"
                                        />
                                    </div>
                                </div>
                                <div className="min-w-0 flex-1">
                                    <h3 className="mb-3 text-base font-semibold text-green-900">
                                        {completedReportableFlows.length} completed flow
                                        {completedReportableFlows.length > 1 ? "s" : ""} ready for
                                        report generation
                                    </h3>
                                    <div className="max-h-52 space-y-2 overflow-y-auto pr-1">
                                        {completedReportableFlows.map((flow) => (
                                            <div
                                                key={flow.id}
                                                className="flex items-start gap-3 rounded-md border border-green-100 bg-white px-3 py-2.5 transition-all duration-150 hover:border-green-200 hover:shadow-xs"
                                            >
                                                <span className="min-w-0 flex-1 wrap-break-word text-sm font-medium text-gray-800">
                                                    {flow.title || flow.id}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="mb-6 rounded-lg border border-red-200 bg-linear-to-br from-red-50 to-red-10 p-5 shadow-xs">
                            <div className="flex items-start gap-3">
                                <div className="mt-0.5 shrink-0">
                                    <div className="rounded-full bg-red-100 p-1.5">
                                        <ExclamationCircleIcon
                                            aria-hidden="true"
                                            className="size-5 text-red-400"
                                        />
                                    </div>
                                </div>
                                <div className="min-w-0 flex-1">
                                    <h3 className="text-base font-semibold text-red-700">
                                        None of the flows run in this session are reportable
                                    </h3>
                                    <p className="mt-1 text-sm text-red-600">
                                        Complete flows with the "REPORTABLE" tag to generate
                                        reports.
                                    </p>
                                </div>
                            </div>
                        </div>
                    )}

                    <DialogFooter className="gap-3 border-t border-gray-200 pt-4 sm:justify-end">
                        <Button variant="outline" onClick={onClose}>
                            Cancel
                        </Button>
                        <Button
                            variant="default"
                            onClick={generateReportHandler}
                            isLoading={loading}
                        >
                            {loading ? "Generating Report..." : "Ok"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    );
};

export default GenerateReportModal;
