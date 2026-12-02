import type { ISavedPrefAPI, IScenarioFormData } from "@pages/scenario/types";

export const CONFIG_NAME_MAX_LENGTH = 50;

// The name becomes part of a web address (PUT /user/scenario-preferences/<name>). Anything that
// gets percent-encoded there (a space becomes %20) is stored encoded, because the login service
// doesn't decode it; these characters pass through unchanged. Starting with a letter or digit
// keeps "." and ".." out of the path.
const CONFIG_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/** Why this name can't be saved, or null if it can. Names are compared ignoring case. */
export const validateConfigName = (rawName: string, existingNames: string[]): string | null => {
    const name = rawName.trim();
    if (!name) return "Enter a name to save this config";
    if (name.length > CONFIG_NAME_MAX_LENGTH) {
        return `Use ${CONFIG_NAME_MAX_LENGTH} characters or fewer`;
    }
    if (!CONFIG_NAME_PATTERN.test(name)) {
        return "Start with a letter or number, then use only letters, numbers, - _ and . (no spaces)";
    }
    // Saving under an existing name would silently replace that config.
    if (existingNames.some((existing) => existing.toLowerCase() === name.toLowerCase())) {
        return "A config with this name already exists, choose a different name";
    }
    return null;
};

/** The form's details in the shape the saved-configs API stores. */
export const toPreferencePayload = (data: IScenarioFormData): ISavedPrefAPI => ({
    subscriber_url: data.subscriberUrl.trim(),
    domain: data.domain,
    version: data.version,
    usecase_id: data.usecaseId,
    np_type: data.npType,
    env: data.env,
    org_id: data.orgId || undefined,
});

/** The saved-configs API's reply, as the form's own shape, keyed by config name. */
export const mapSavedPreferences = (
    raw: Record<string, ISavedPrefAPI>
): Record<string, IScenarioFormData> =>
    Object.fromEntries(
        Object.entries(raw).map(([name, saved]) => [
            name,
            {
                subscriberUrl: saved.subscriber_url,
                domain: saved.domain,
                version: saved.version,
                usecaseId: saved.usecase_id,
                npType: saved.np_type,
                env: saved.env,
                orgId: saved.org_id,
            },
        ])
    );
