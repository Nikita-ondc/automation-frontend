import { Router } from "express";
import {
	fetchConfig,
	generateReport,
	getMandatoryProgress,
	getSessionsForConfig,
	handleTriggerRequest,
	validatePayload,
	getPredefinedFlows,
	getExample,
	getCurrentStateFlow,
	proceedFlow,
	newFlow,
	updateFlow,
	getActions
} from "../controllers/flowController";
import validateRequiredParams from "../middlewares/generic";
import otelTracing from "../services/tracing-service";
import { getSessionService } from "../services/sessionService";
import axios from "axios";
import logger from "@ondc/automation-logger";
const router = Router();

router.get("/", fetchConfig);
router.post("/report", otelTracing("", "query.sessionId"), generateReport);
router.get(
	"/sessions-for-config",
	otelTracing("query.subscriberUrl", "query.domain"),
	getSessionsForConfig
);
router.get(
	"/mandatory-progress",
	otelTracing("query.sessionId", "query.domain"),
	getMandatoryProgress
);
router.post(
	"/trigger/:action",
	otelTracing(
		"query.transaction_id",
		"query.session_id",
		"query.subscriber_url"
	),
	handleTriggerRequest
);
router.post(
	"/validate/:action",
	otelTracing(
		"body.context.transaction_id",
		"",
		"body.context.bap_id",
		"body.context.bpp_id"
	),
	validatePayload
);
router.get("/customFlow", getPredefinedFlows);
router.post("/examples", getExample);
router.get(
	"/current-state",
	validateRequiredParams(["session_id", "transaction_id"]),
	otelTracing("query.transaction_id", "query.session_id"),
	getCurrentStateFlow
);
router.post(
	"/proceed",
	otelTracing("body.transaction_id", "body.session_id"),
	proceedFlow
);
router.post(
	"/new",
	otelTracing("body.transaction_id", "body.session_id"),
	newFlow
);
router.post("/external-form", async (req, res) => {
	try {
		const { link, data, enctype } = req.body as {
			link: string;
			data: unknown;
			enctype?: string;
		};
		const ct = (enctype || "").toLowerCase();

		let forwardBody: unknown;
		const headers: Record<string, string> = {};

		if (ct.includes("multipart/form-data")) {
			const fd = new FormData();
			const record = (data ?? {}) as Record<string, string | string[]>;
			for (const [key, value] of Object.entries(record)) {
				if (Array.isArray(value)) {
					for (const v of value) fd.append(key, v);
				} else {
					fd.append(key, String(value));
				}
			}
			forwardBody = fd;
		} else if (ct.includes("application/x-www-form-urlencoded")) {
			forwardBody = data;
			headers["Content-Type"] = "application/x-www-form-urlencoded";
		} else {
			forwardBody = data;
		}

		const exRes = await axios.post(link, forwardBody, { headers });
		logger.info("Submission response", { status: exRes.status, url: link });
		res.status(exRes.status).send(exRes.data);
	} catch (e) {
		logger.error("GATE WAY ERROR", {}, e);
		res.status(500).send("GATEWAY ERROR");
	}
});

// Reject non-http(s) schemes and private / loopback / link-local hosts so the
// proxy below can't be abused to reach internal services (SSRF) with a URL that
// arrived from a network payload (items[*].xinput.form.url).
function isAllowedFormUrl(link: string): boolean {
	try {
		const u = new URL(link);
		if (u.protocol !== "http:" && u.protocol !== "https:") return false;
		const host = u.hostname.toLowerCase();
		if (host === "localhost" || host === "0.0.0.0" || host === "::1" || host.endsWith(".local")) return false;
		if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return false;
		if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
		if (/^169\.254\./.test(host)) return false;
		return true;
	} catch {
		return false;
	}
}

// Fetch a seller-hosted xInput form's raw HTML server-side (browser can't due to CORS).
//   GET /flow/external-form?link=<encoded form url>  ->  text/html
router.get("/external-form", async (req, res) => {
	try {
		const link = String(req.query.link || "");
		if (!isAllowedFormUrl(link)) {
			res.status(400).send("INVALID OR DISALLOWED FORM URL");
			return;
		}
		const exRes = await axios.get(link, { responseType: "text" });
		res.status(exRes.status).type("html").send(exRes.data);
	} catch (e) {
		logger.error("FORM FETCH ERROR", {}, e);
		res.status(502).send("GATEWAY ERROR");
	}
});
router.post("/custom-flow", otelTracing( 'body.session_id'), updateFlow)
router.post("/actions", otelTracing("body.domain", "body.version"), getActions)

/**
 * Resolve a public ride-tracking token into the ids the tracking page needs.
 *
 *   GET /flow/track-context?token=<sessionId>.<transactionId>
 *
 * Both ids appear verbatim, separated by a dot. Session ids come from
 * express-session via uid-safe — URL-safe base64, so `[A-Za-z0-9_-]` and NOT
 * hex — while the transaction id is a UUID. Neither alphabet contains a dot,
 * which is what makes the split unambiguous without fixed widths.
 *
 * Minted by the BPP's on_track generator (`createTrackingURL` in the TRV10 flow
 * helperLib) and delivered to the buyer as `message.tracking.url`.
 *
 * This is deliberately the only seam between the link and the ids: swapping the
 * derived token for a random, Redis-backed one later changes this handler and
 * the flow helper, and nothing else.
 *
 * NOTE: the token is derived, not granted — it authorizes nothing, and anyone
 * holding the link can view the ride. Same exposure as the seller-hosted xInput
 * form URLs, which carry both ids in the query string.
 *
 * Returns: { session_id, transaction_id, domain, version }
 */
const TRACK_TOKEN_RE =
	/^([A-Za-z0-9_-]+)\.([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;

router.get("/track-context", async (req, res) => {
	// Session ids are case-sensitive, so the token must not be normalised.
	const match = TRACK_TOKEN_RE.exec(String(req.query.token || ""));
	if (!match) {
		res.status(400).send({ message: "Invalid tracking link" });
		return;
	}

	const [, sessionId, transactionId] = match;

	try {
		const session = await getSessionService(sessionId);
		// The token pairs a session with a transaction; make sure the transaction
		// actually belongs to it, so a known session id can't be combined with an
		// arbitrary transaction id.
		if (!session?.transactionIds?.includes(transactionId)) {
			res.status(404).send({ message: "Tracking link not found" });
			return;
		}
		res.status(200).send({
			session_id: sessionId,
			transaction_id: transactionId,
			domain: session.domain,
			version: session.version,
		});
	} catch (e) {
		// getSessionService throws for both "not found" and Redis failures; the
		// public page must not distinguish them.
		logger.error("Error resolving tracking token", {}, e);
		res.status(404).send({ message: "Tracking link not found" });
	}
});

/**
 * Road-following route proxy for the ride map (Real-Time Ride Map Integration).
 * Keeps the OSRM call server-side (CORS / rate-limit hygiene).
 *
 *   GET /flow/route?from=<lat,lng>&to=<lat,lng>
 *
 * Returns: { geometry: [[lat, lng], ...], distance: <m>, duration: <s> }
 * `geometry` is ordered [lat, lng] for direct use with Leaflet polylines.
 */
const OSRM_BASE = process.env.OSRM_BASE_URL || "https://router.project-osrm.org";

const parseLatLng = (s?: string): [number, number] | null => {
	if (!s) return null;
	const [lat, lng] = s.split(",").map((p) => Number(p.trim()));
	if (Number.isFinite(lat) && Number.isFinite(lng)) return [lat, lng];
	return null;
};

router.get("/route", async (req, res) => {
	try {
		const from = parseLatLng(req.query.from as string);
		const to = parseLatLng(req.query.to as string);
		if (!from || !to) {
			res.status(400).send({ message: "from and to are required as 'lat,lng'" });
			return;
		}
		// OSRM expects lng,lat order.
		const coords = `${from[1]},${from[0]};${to[1]},${to[0]}`;
		const url = `${OSRM_BASE}/route/v1/driving/${coords}?overview=full&geometries=geojson`;
		const osrm = await axios.get(url);
		const route = osrm.data?.routes?.[0];
		if (!route) {
			res.status(502).send({ message: "No route found" });
			return;
		}
		// GeoJSON is [lng, lat]; flip to [lat, lng] for Leaflet.
		const geometry = (route.geometry?.coordinates ?? []).map(
			([lng, lat]: [number, number]) => [lat, lng]
		);
		res
			.status(200)
			.send({ geometry, distance: route.distance, duration: route.duration });
	} catch (e) {
		logger.error("Error fetching route from OSRM", {}, e);
		res.status(500).send({ message: "Error fetching route" });
	}
});

/**
 * Place search (geocoding) proxy for the ride map pickers — OpenStreetMap Nominatim.
 * Kept server-side to set a User-Agent and respect usage policy.
 *
 *   GET /flow/geocode?q=<place>
 *
 * Returns: [{ name, lat, lng }]
 */
const NOMINATIM_BASE =
	process.env.NOMINATIM_BASE_URL || "https://nominatim.openstreetmap.org";

router.get("/geocode", async (req, res) => {
	try {
		const q = (req.query.q as string)?.trim();
		if (!q) {
			res.status(400).send({ message: "q is required" });
			return;
		}
		const resp = await axios.get(`${NOMINATIM_BASE}/search`, {
			// Restrict search results to India only — the picker cannot find places outside India.
			params: { q, format: "json", limit: 6, addressdetails: 0, countrycodes: "in" },
			headers: { "User-Agent": "ondc-automation-ride-map/1.0" },
		});
		const results = (resp.data ?? []).map((r: any) => ({
			name: r.display_name,
			lat: Number(r.lat),
			lng: Number(r.lon),
		}));
		res.status(200).send(results);
	} catch (e) {
		logger.error("Error geocoding place", {}, e);
		res.status(500).send({ message: "Error geocoding place" });
	}
});

export default router;
