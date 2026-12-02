// Raw shape of a single form field descriptor as returned by the API. The UI-specific
// `FormConfigType` (widget variants, RJSF schema, etc.) is owned by the form renderer,
// not the API layer — callers cast into it at the point of consumption.
export type IFlowFormFieldConfig = Record<string, unknown>;

export interface IFlowResponse {
    inputs?: IFlowFormFieldConfig[];
    // Playground mock returns these from /flows/proceed (actUponFlow → sendSuccess). HTTP is
    // always 200, so callers must inspect `success` to know whether the action actually dispatched.
    success?: boolean;
    message?: string;
    jobIds?: string[];
    [key: string]: unknown;
}

export interface IActionsResponse {
    actions: string[];
}

export interface RouteResponse {
    geometry: [number, number][]; // [lat, lng] points, road-following
    distance: number; // metres
    duration: number; // seconds
}

export interface GeocodeResult {
    name: string;
    lat: number;
    lng: number;
}

/** What a public ride-tracking token resolves to (`GET /flow/track-context`). */
export interface TrackContextResponse {
    session_id: string;
    transaction_id: string;
    domain: string;
    version: string;
}

/**
 * One session matching a Scenario Testing config's identity, as returned by
 * `GET /flow/sessions-for-config`. Only the fields the UI actually reads:
 * `sessionId` to resume or open its report, `createdAt` to sort and number by,
 * `lastActivityAt` to show when the session was last updated,
 * `reportExists` to pick the "View reports" list, `status` to filter the
 * Launch list down to resumable ("active") sessions, `npType` + `npId`
 * to reopen a session as the side it was created for (a `https://testing`
 * config's sessions are stored under real buyer/seller endpoints, not that URL),
 * and `mandatory` for the session's Mandatory value as its report stored it
 * (the same one Past reports shows) — null until its report is generated.
 */
export interface IConfigSession {
    sessionId: string;
    createdAt: string;
    lastActivityAt: string;
    reportExists: boolean;
    status: "active" | "expired";
    npType: "BAP" | "BPP";
    npId: string;
    mandatory: { total: number; completed: number } | null;
}
