import type { IDomain } from "@pages/schema-validation/types";
import type { ScenarioFormDraft } from "@store/slices/scenarioDraftSlice";
import type { IConfigCardItem } from "@pages/scenario/types";

/**
 * NP Portal's "Continue to Workbench" button opens /scenario with a card's
 * identity as Base64 query params. `organisation_interest_id` (encrypted with a
 * key only NP Portal holds) is removed with the rest once handled, but not read.
 */
const LINK_PARAM_KEYS = [
    "subscriber_url",
    "domain_code",
    "participant_role",
    "organisation_interest_id",
] as const;

export interface INpPortalLink {
    subscriberUrl: string;
    domain: string;
    npType: "BAP" | "BPP";
}

/** Base64 (as sent in a URL) to text; null when it isn't valid Base64 or is empty. */
const decodeBase64 = (value: string | null): string | null => {
    if (!value) return null;
    try {
        // A "+" sent without percent-encoding arrives as a space.
        const binary = atob(value.replace(/ /g, "+"));
        const text = new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
        return text.trim() || null;
    } catch {
        return null;
    }
};

/** The card NP Portal sent, or null unless all three values are present and valid. */
export const parseNpPortalLink = (params: URLSearchParams): INpPortalLink | null => {
    const subscriberUrl = decodeBase64(params.get("subscriber_url"));
    const domain = decodeBase64(params.get("domain_code"));
    const role = decodeBase64(params.get("participant_role"))?.toUpperCase();
    if (!subscriberUrl || !domain || (role !== "BAP" && role !== "BPP")) return null;
    return { subscriberUrl, domain, npType: role };
};

/** The link's own query string, as received, so a login can bring the user back to it. */
export const npPortalLinkSearch = (params: URLSearchParams): string => {
    if (!parseNpPortalLink(params)) return "";
    const kept = new URLSearchParams();
    LINK_PARAM_KEYS.forEach((key) => {
        const value = params.get(key);
        if (value !== null) kept.set(key, value);
    });
    return `?${kept.toString()}`;
};

/** The same params with the link's keys removed. */
export const withoutNpPortalLink = (params: URLSearchParams): URLSearchParams => {
    const rest = new URLSearchParams(params);
    LINK_PARAM_KEYS.forEach((key) => rest.delete(key));
    return rest;
};

// "Paytm.com/test/" and "https://paytm.com/test" are the same address to NP Portal.
const sameUrl = (a: string, b: string): boolean => {
    const bare = (url: string) =>
        url
            .trim()
            .replace(/^https?:\/\//i, "")
            .replace(/\/+$/, "")
            .toLowerCase();
    return bare(a) === bare(b);
};

const sameText = (a: string, b: string): boolean =>
    a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The user's own config card for what NP Portal sent: same subscriber URL, domain
 * and role. NP Portal doesn't send a version or use case, so several cards can
 * match; the first one in the list order wins.
 */
export const findConfigForLink = (
    cards: IConfigCardItem[],
    link: INpPortalLink
): IConfigCardItem | undefined =>
    cards.find(
        (card) =>
            sameUrl(card.data.subscriberUrl ?? "", link.subscriberUrl) &&
            sameText(card.data.domain ?? "", link.domain) &&
            card.data.npType === link.npType
    );

/**
 * What to pre-fill in the New session form when no config matches. A domain
 * Workbench doesn't have is left blank (the dropdown only accepts its own list),
 * and a URL sent without http(s) gets https:// so it passes the form's check.
 * Version and use case are never guessed.
 */
export const npPortalLinkToDraft = (
    link: INpPortalLink,
    domains: IDomain[]
): ScenarioFormDraft => ({
    subscriberUrl: /^https?:\/\//i.test(link.subscriberUrl)
        ? link.subscriberUrl
        : `https://${link.subscriberUrl}`,
    domain: domains.find((d) => sameText(d.key, link.domain))?.key ?? "",
    version: "",
    usecaseId: "",
    npType: link.npType,
    env: "PRE-PRODUCTION",
    orgId: "",
    config: "",
});
