import {
    CONFIG_NAME_MAX_LENGTH,
    mapSavedPreferences,
    toPreferencePayload,
    validateConfigName,
} from "@pages/scenario/savedConfig";
import type { IScenarioFormData } from "@pages/scenario/types";

describe("validateConfigName", () => {
    it.each(["my-config", "kiranakart-buyer", "RET10_v1.2.5", "a", "Test_1.0"])(
        "accepts %p",
        (name) => {
            expect(validateConfigName(name, [])).toBeNull();
        }
    );

    it("trims before checking, and rejects an empty name", () => {
        expect(validateConfigName("  ok  ", [])).toBeNull();
        // A space inside the name is refused (it would be stored as %20).
        expect(validateConfigName("o k", [])).toMatch(/no spaces/);
        expect(validateConfigName("   ", [])).toMatch(/Enter a name/);
        expect(validateConfigName("", [])).toMatch(/Enter a name/);
    });

    it.each([
        "my config",
        "a/b",
        "a?b",
        "a#b",
        "a%20b",
        "$x",
        "..",
        ".hidden",
        "-x",
        "_x",
        "naïve",
    ])("rejects %p (not safe in a web address, or not a plain name)", (name) => {
        expect(validateConfigName(name, [])).toMatch(/Start with a letter or number/);
    });

    it("limits the length", () => {
        expect(validateConfigName("a".repeat(CONFIG_NAME_MAX_LENGTH), [])).toBeNull();
        expect(validateConfigName("a".repeat(CONFIG_NAME_MAX_LENGTH + 1), [])).toMatch(
            /characters or fewer/
        );
    });

    it("blocks a name that already exists, ignoring case, so nothing is silently replaced", () => {
        expect(validateConfigName("Kiranakart", ["kiranakart", "other"])).toMatch(/already exists/);
        expect(validateConfigName("new-one", ["kiranakart"])).toBeNull();
    });
});

describe("toPreferencePayload / mapSavedPreferences", () => {
    const form: IScenarioFormData = {
        subscriberUrl: "  https://shop.example.com/ondc  ",
        domain: "ONDC:RET10",
        version: "1.2.5",
        usecaseId: "GROCERY",
        npType: "BAP",
        env: "PRE-PRODUCTION",
        orgId: "11899",
    };

    it("builds the API payload, trimming the URL and omitting an empty organisation", () => {
        expect(toPreferencePayload(form)).toEqual({
            subscriber_url: "https://shop.example.com/ondc",
            domain: "ONDC:RET10",
            version: "1.2.5",
            usecase_id: "GROCERY",
            np_type: "BAP",
            env: "PRE-PRODUCTION",
            org_id: "11899",
        });
        expect(toPreferencePayload({ ...form, orgId: "" }).org_id).toBeUndefined();
    });

    it("reads back what it stored", () => {
        const payload = toPreferencePayload(form);
        expect(mapSavedPreferences({ mine: payload }).mine).toEqual({
            ...form,
            subscriberUrl: "https://shop.example.com/ondc",
        });
    });
});
