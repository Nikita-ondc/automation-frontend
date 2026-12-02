import type { IDomain } from "@pages/schema-validation/types";
import type { IConfigCardItem } from "@pages/scenario/types";
import {
    findConfigForLink,
    npPortalLinkSearch,
    npPortalLinkToDraft,
    parseNpPortalLink,
    withoutNpPortalLink,
} from "@pages/scenario/npPortalLink";

const b64 = (text: string) => Buffer.from(text, "utf-8").toString("base64");
const params = (obj: Record<string, string>) => new URLSearchParams(obj);
const link = (url: string, domain: string, role: string) =>
    params({ subscriber_url: b64(url), domain_code: b64(domain), participant_role: b64(role) });

// The example URL from NP Portal.
const NP_PORTAL_EXAMPLE =
    "organisation_interest_id=U2FsdGVkX18KXi58tPS2LZa3Sn%2FmkE6J2ryDIBr3J3s%3D&subscriber_url=aHR0cHM6Ly9jaGVja2luZ2FnYWluLmNvbQ%3D%3D&domain_code=T05EQzpSRVQxMA%3D%3D&participant_role=QkFQ";

const card = (subscriberUrl: string, domain: string, npType: string, id = "c"): IConfigCardItem =>
    ({
        id,
        source: "np_portal",
        data: {
            subscriberUrl,
            domain,
            npType,
            version: "1.2.5",
            usecaseId: "GROCERY",
            env: "PRE-PRODUCTION",
        },
        missingFields: [],
    }) as IConfigCardItem;

describe("parseNpPortalLink", () => {
    it("reads NP Portal's own example link", () => {
        expect(parseNpPortalLink(new URLSearchParams(NP_PORTAL_EXAMPLE))).toEqual({
            subscriberUrl: "https://checkingagain.com",
            domain: "ONDC:RET10",
            npType: "BAP",
        });
    });

    it("accepts a URL without http(s), and a lower-case role", () => {
        expect(parseNpPortalLink(link("Paytm.com/test", "ONDC:RET14", "bpp"))).toEqual({
            subscriberUrl: "Paytm.com/test",
            domain: "ONDC:RET14",
            npType: "BPP",
        });
    });

    it("keeps a '+' that arrived unencoded (as a space) in the Base64", () => {
        // "???>>>" encodes to "Pz8/Pj4+" — the "+" is what a raw query string turns into a space.
        const raw = new URLSearchParams(
            `subscriber_url=${b64("???>>>")}&domain_code=${b64("ONDC:RET10")}&participant_role=${b64("BAP")}`
        );
        expect(parseNpPortalLink(raw)?.subscriberUrl).toBe("???>>>");
    });

    it.each([
        [
            "a missing param",
            params({ subscriber_url: b64("https://a.com"), participant_role: b64("BAP") }),
        ],
        [
            "Base64 that isn't Base64",
            params({
                subscriber_url: "%%%",
                domain_code: b64("ONDC:RET10"),
                participant_role: b64("BAP"),
            }),
        ],
        ["a role that isn't BAP or BPP", link("https://a.com", "ONDC:RET10", "BUYER")],
        ["an empty value", link("   ", "ONDC:RET10", "BAP")],
        ["no params at all", params({})],
    ])("returns null for %s", (_label, p) => {
        expect(parseNpPortalLink(p)).toBeNull();
    });
});

describe("npPortalLinkSearch / withoutNpPortalLink", () => {
    it("keeps exactly the link's own params, as received, only when the link is valid", () => {
        const p = new URLSearchParams(`${NP_PORTAL_EXAMPLE}&view=new&other=1`);
        const kept = new URLSearchParams(npPortalLinkSearch(p));
        expect([...kept.keys()].sort()).toEqual([
            "domain_code",
            "organisation_interest_id",
            "participant_role",
            "subscriber_url",
        ]);
        expect(kept.get("subscriber_url")).toBe(p.get("subscriber_url"));
        expect(npPortalLinkSearch(params({ subscriber_url: "x" }))).toBe("");
    });

    it("removes the link's params and leaves the others", () => {
        const rest = withoutNpPortalLink(
            new URLSearchParams(`${NP_PORTAL_EXAMPLE}&view=new&config=mine`)
        );
        expect(rest.toString()).toBe("view=new&config=mine");
    });
});

describe("findConfigForLink", () => {
    const wanted = {
        subscriberUrl: "https://shop.example.com/ondc",
        domain: "ONDC:RET10",
        npType: "BAP" as const,
    };

    it("matches ignoring the scheme, a trailing slash and upper/lower case", () => {
        const cards = [card("SHOP.example.com/ondc/", "ondc:ret10", "BAP", "hit")];
        expect(findConfigForLink(cards, wanted)?.id).toBe("hit");
    });

    it("needs the same domain and the same role", () => {
        const cards = [
            card("https://shop.example.com/ondc", "ONDC:RET11", "BAP"),
            card("https://shop.example.com/ondc", "ONDC:RET10", "BPP"),
            card("https://other.example.com/ondc", "ONDC:RET10", "BAP"),
        ];
        expect(findConfigForLink(cards, wanted)).toBeUndefined();
    });

    it("takes the first of several matches (they differ only by version / use case)", () => {
        const cards = [
            card("https://shop.example.com/ondc", "ONDC:RET10", "BAP", "first"),
            card("https://shop.example.com/ondc", "ONDC:RET10", "BAP", "second"),
        ];
        expect(findConfigForLink(cards, wanted)?.id).toBe("first");
    });
});

describe("npPortalLinkToDraft", () => {
    const domains = [{ key: "ONDC:RET10", version: [] }] as unknown as IDomain[];

    it("fills URL, domain and role; never version or use case", () => {
        expect(
            npPortalLinkToDraft(
                { subscriberUrl: "https://a.com", domain: "ondc:ret10", npType: "BPP" },
                domains
            )
        ).toMatchObject({
            subscriberUrl: "https://a.com",
            domain: "ONDC:RET10",
            npType: "BPP",
            version: "",
            usecaseId: "",
        });
    });

    it("adds https:// to a URL sent without a scheme, and leaves an unsupported domain blank", () => {
        const draft = npPortalLinkToDraft(
            { subscriberUrl: "Paytm.com/test", domain: "ONDC:UNKNOWN", npType: "BAP" },
            domains
        );
        expect(draft.subscriberUrl).toBe("https://Paytm.com/test");
        expect(draft.domain).toBe("");
    });
});
