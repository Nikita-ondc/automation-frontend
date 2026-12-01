import { GetRequestEndpoint } from "@components/DomainFlowRunner/utils/get-request-endpoint";

/** The subscriber URL that means "simulate both sides": one launch opens a buyer + seller pair. */
export const isTestingSubscriberUrl = (url: string): boolean => {
    const trimmed = url.trim();
    return trimmed === "https://testing" || trimmed === "http://testing";
};

/**
 * The two real sessions a testing launch creates, in launch order. Each one is
 * stored under the other side's mock endpoint (its npId), never under
 * "https://testing" — so anything looking those sessions up must use these.
 */
export const testingPairSessions = (domain: string, version: string) => [
    { npType: "BPP", subscriberUrl: GetRequestEndpoint(domain, version, "BAP") },
    { npType: "BAP", subscriberUrl: GetRequestEndpoint(domain, version, "BPP") },
];
