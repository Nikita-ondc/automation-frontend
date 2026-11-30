// FILE: uiController.ts
import { Request, Response } from "express";
import { fetchConfigService } from "../services/flowService";
import { updateFlowService } from "../services/sessionService";
import axios from "../utils/axios";
import { TriggerInput } from "../interfaces/triggerData";
import { ACK, NACK, ERROR } from "../constants/response";
import getPredefinedFlowConfig, {
	fetchExampleConfig,
} from "../config/unittestConfig";
import logger from "@ondc/automation-logger";
import { saveLog } from "../utils/console";
import { buildMockBaseURL } from "../utils";
import { getLoggerMeta } from "../utils/logger-meta-utilts";
import { loadPortalConfig } from "../config/portalConfig";
import { fetchFlows, fetchSession, fetchSessions } from "../services/portalDbService";
import { getRawSession } from "../services/dbService";

export const fetchConfig = (req: Request, res: Response) => {
	try {
		const config = fetchConfigService();
		res.status(200).json(config);
	} catch (error: any) {
		if (error.message === "Config not found") {
			res.status(404).json({ error: error.message });
		} else {
			res.status(500).json({ error: "Internal Server Error" });
		}
	}
};

export const generateReport = async (
	req: Request,
	res: Response,
): Promise<void> => {
	const sessionId = req.query.sessionId as string;
	const userId = req.query.user_id as string | undefined;
	const body = req.body;
	if (!sessionId) {
		res.status(400).json({ error: "session_id is required" });
		return;
	}
	try {
		const reportParams: Record<string, string> = { sessionId };
		if (userId) {
			reportParams.user_id = userId;
		}
		const response = await axios.post(
			`${process.env.REPORTING_SERVICE}/generate-report`,
			body,
			{
				params: reportParams,
				headers: {
					"X-Request-ID": req.correlationId,
				},
			},
		);
		if (response.status === 200) {
			res.status(200).json({
				message: "Report generated successfully",
				data: response.data,
			});
		}
	} catch (error: any) {
		logger.error("Error generating report", { sessionId, body }, error);
		res
			.status(500)
			.json({ error: "Failed to generate report", details: error.message });
	}
};

/** Trailing slashes aren't meaningful in a subscriber URL; drop them before comparing. */
const normalizeUrl = (url: string): string => url.trim().replace(/\/+$/, "");

/**
 * The real, authoritative MANDATORY-tagged flow IDs for one domain/version/
 * usecase build — read from the protocol catalog (the exact same call the NP
 * Portal API itself uses, in `portalController.ts`'s `fetchSessionFlowMeta`,
 * to count mandatory vs optional flows). Never guessed, never duplicated.
 */
const getMandatoryFlowIds = async (
	config: ReturnType<typeof loadPortalConfig>,
	domain: string,
	version: string,
	usecaseId: string,
): Promise<string[]> => {
	const flows = await fetchFlows(config, {
		domains: [domain],
		versions: [version],
		usecases: [usecaseId],
		tagMatch: "any",
		sort: "flow_id",
		order: "asc",
	});
	return flows.filter((f) => f.tags?.includes("MANDATORY")).map((f) => f.flowId);
};

/**
 * GET /flow/report-status — for a Scenario Testing config's own 6 identity
 * fields (subscriber URL, domain, version, use case, role, organisation),
 * whether its most recent matching session has a report that is genuinely
 * *reportable* — every MANDATORY flow for this build passed — not merely a
 * report that happens to exist. A report can exist from an earlier, partial,
 * or failed run; `reportExists` alone says nothing about its quality.
 *
 * Reuses the same session search that powers the external Portal API
 * (`portalDbService.fetchSessions`), so "exact config" means exactly what the
 * Portal API already means by it — no new matching rules invented here.
 * Sessions come back newest-first, so the first subscriber-URL match (compared
 * with trailing slashes ignored, since the exact-match DB filter can't) is the
 * config's latest run.
 */
export const getReportStatus = async (
	req: Request,
	res: Response,
): Promise<void> => {
	const { subscriberUrl, domain, version, usecaseId, npType, orgId } =
		req.query as Record<string, string | undefined>;
	if (!subscriberUrl || !domain || !version || !usecaseId || !npType || !orgId) {
		res.status(400).json({
			error:
				"subscriberUrl, domain, version, usecaseId, npType and orgId are all required",
		});
		return;
	}
	if (npType !== "BAP" && npType !== "BPP") {
		res.status(400).json({ error: "npType must be BAP or BPP" });
		return;
	}
	try {
		const config = loadPortalConfig();
		const { sessions } = await fetchSessions(config, orgId, {
			domains: [domain],
			versions: [version],
			usecaseIds: [usecaseId],
			npType,
		});
		const target = normalizeUrl(subscriberUrl);
		const match = sessions.find((s) => normalizeUrl(s.npId ?? "") === target);

		if (!match?.reportExists) {
			res.status(200).json({ hasReport: false });
			return;
		}

		// A report existing is not enough on its own — only count it when every
		// mandatory flow for this exact build genuinely passed. A build with no
		// mandatory flows at all has nothing to verify, so it never counts.
		const mandatoryIds = await getMandatoryFlowIds(config, domain, version, usecaseId);
		const raw = await getRawSession(match.sessionId);
		const isReportable =
			mandatoryIds.length > 0 &&
			mandatoryIds.every((id) => raw?.flowMap[id] === "PASS");

		res.status(200).json({
			hasReport: isReportable,
			sessionId: isReportable ? match.sessionId : undefined,
		});
	} catch (error: any) {
		logger.error(
			"Error checking report status",
			{ subscriberUrl, domain, version, usecaseId, npType, orgId },
			error,
		);
		res.status(500).json({ error: "Failed to check report status" });
	}
};

/**
 * GET /flow/mandatory-progress — has every MANDATORY flow in this session
 * finished running (all its steps done), regardless of pass/fail?
 *
 * Deliberately NOT "has every mandatory flow passed" — pass/fail is only ever
 * decided by Generate Report's own validation step, so waiting for a verdict
 * before triggering that same step would be circular. This is the live signal
 * (built from `flowRuns`, independent of any report) used to decide *when* to
 * auto-generate; whether the resulting report then satisfies `getReportStatus`
 * above is a separate, later question.
 *
 * Takes only `sessionId` + the build's own identity — no `orgId`, since the
 * page that calls this (Flow Testing) is never handed one. The session's own
 * `orgId` is looked up from its raw record first; the real per-flow step
 * matching (form steps auto-pass, technical-cancellation special case, etc.)
 * is genuinely nuanced, so it is never reimplemented here — only ever reused
 * from the same org-scoped computation the Portal API itself relies on.
 */
export const getMandatoryProgress = async (
	req: Request,
	res: Response,
): Promise<void> => {
	const { sessionId, domain, version, usecaseId } =
		req.query as Record<string, string | undefined>;
	if (!sessionId || !domain || !version || !usecaseId) {
		res.status(400).json({
			error: "sessionId, domain, version and usecaseId are all required",
		});
		return;
	}
	try {
		const config = loadPortalConfig();
		const mandatoryIds = await getMandatoryFlowIds(config, domain, version, usecaseId);
		if (mandatoryIds.length === 0) {
			res.status(200).json({ allMandatoryDone: false });
			return;
		}
		const raw = await getRawSession(sessionId);
		if (!raw?.orgId) {
			// No organisation on record for this session — nothing to verify
			// against, so never auto-trigger rather than guess.
			res.status(200).json({ allMandatoryDone: false });
			return;
		}
		const session = await fetchSession(config, raw.orgId, sessionId);
		if (!session) {
			res.status(200).json({ allMandatoryDone: false });
			return;
		}
		const progressById = new Map(session.flowSummary.map((f) => [f.flowId, f]));
		const allMandatoryDone = mandatoryIds.every((id) => {
			const progress = progressById.get(id);
			return (
				!!progress &&
				progress.totalSteps > 0 &&
				progress.passedSteps + progress.failedSteps === progress.totalSteps
			);
		});
		res.status(200).json({ allMandatoryDone });
	} catch (error: any) {
		logger.error(
			"Error checking mandatory flow progress",
			{ sessionId, domain, version, usecaseId },
			error,
		);
		res.status(500).json({ error: "Failed to check mandatory flow progress" });
	}
};

export const handleTriggerRequest = async (
	req: Request,
	res: Response,
): Promise<void> => {
	try {
		logger.info(`Triggering action ${req.params.action}`);
		const action = req.params.action;
		if (
			!req.query.action_id ||
			!req.query.transaction_id ||
			!req.query.subscriber_url ||
			!req.query.session_id
		) {
			res.status(400).send("Bad Request");
			return;
		}
		const triggerInput: TriggerInput = req.body;

		saveLog(req.query.session_id as string, `Sending action ${action}`);

		const response = await axios.post(
			await buildMockBaseURL(
				`trigger/api-service/${action}`,
				req.query.session_id as string,
			),
			triggerInput,
			{
				params: {
					// subscriber_url: req.query.subscriber_url,
					// action_id: req.query.action_id,
					// transaction_id: req.query.transaction_id,
					...req.query,
				},
				headers: {
					"X-Request-ID": req.correlationId,
				},
			},
		);
		logger.info("response" + JSON.stringify(response.data));
		if (response.status === 200) {
			res.status(200).send(ACK);
		} else {
			res.status(response.status).send("unknown");
		}
	} catch (error: any) {
		logger.error(
			"Error handling trigger request",
			{
				action: req.params.action,
				sessionId: req.query.session_id,
				transactionId: req.query.transaction_id,
				subscriberUrl: req.query.subscriber_url,
			},
			error,
		);
		if (error.response && error.response.status === 400) {
			res.status(400).send(NACK);
		} else if (error.response && error.response.status === 500) {
			res.status(500).send(ERROR);
		} else {
			res.status(500).send(ERROR);
		}
	}
};

export const validatePayload = async (
	req: Request,
	res: Response,
): Promise<void> => {
	const action = req.params.action;
	const payload = req.body;

	if (!action) {
		res.status(400).send({ message: "action is required param" });
		return;
	}

	const domain = payload?.context?.domain;
	const version = payload?.context?.version || payload?.context?.core_version;

	if (!domain) {
		res.status(400).send({ message: "context should have domain" });
		return;
	}

	if (!version) {
		res.status(400).send({ message: "context should have version" });
		return;
	}

	try {
		const response = await axios.post(
			`${
				process.env.API_SERVICE as string
			}/${domain}/${version}/test/${action}`,
			payload,
		);

		res.send(response.data);
	} catch (e) {
		logger.error("error while validating payload", e);
		res.status(500).send(ERROR);
	}
};

export const getPredefinedFlows = async (
	_req: Request,
	res: Response,
): Promise<void> => {
	const config = getPredefinedFlowConfig();

	if (!config) {
		res
			.status(500)
			.send({ error: true, message: "Error while fetching config" });
	}

	res.send(config);
};

export const getExample = async (
	req: Request,
	res: Response,
): Promise<void> => {
	const { filePath } = req.body;
	const config = fetchExampleConfig(filePath);

	if (!config) {
		res
			.status(500)
			.send({ error: true, message: "Error while fetching config" });
	}

	res.send(config);
};

export const getCurrentStateFlow = async (
	req: Request,
	res: Response,
): Promise<void> => {
	try {
		const { session_id, transaction_id } = req.query;
		const url = await buildMockBaseURL(
			"flows/current-status",
			session_id as string,
		);
		const response = await axios.get(url, {
			params: {
				session_id,
				transaction_id,
			},
			headers: {
				"X-Request-ID": req.correlationId,
			},
		});
		res.status(response.status).send(response.data);
	} catch (e) {
		logger.error(
			"error while fetching current state flow",
			{
				session_id: req.query.session_id,
				transaction_id: req.query.transaction_id,
			},
			e,
		);
		res.status(500).send(ERROR);
	}
};

export const proceedFlow = async (req: Request, res: Response) => {
	try {
		const { session_id, transaction_id } = req.body;
		console.log("proceedFlow req.body", req.body);
		if (!session_id || !transaction_id) {
			res
				.status(400)
				.send({ message: "session_id and transaction_id are required" });
			return;
		}
		console.log("before calling mock service ++++++++++++++");
		const url = await buildMockBaseURL("flows/proceed", session_id as string);
		console.log("after calling mock service", url);
		const response = await axios.post(url, req.body, {
			headers: {
				"X-Request-ID": req.correlationId,
			},
		});
		console.log("after calling mock service response", response.data);
		res.status(response.status).send(response.data);
	} catch (e) {
		logger.error(
			"error while proceeding flow",
			{
				session_id: req.body.session_id,
				transaction_id: req.body.transaction_id,
			},
			e,
		);
		res.status(500).send(ERROR);
	}
};

export const newFlow = async (req: Request, res: Response) => {
	try {
		const { session_id, transaction_id, flow_id } = req.body;
		if (!session_id || !transaction_id || !flow_id) {
			res.status(400).send({
				message: "session_id, transaction_id and flow_id are required",
			});
			return;
		}
		const url = await buildMockBaseURL("flows/new", session_id as string);
		const response = await axios.post(url, req.body, {
			headers: {
				"X-Request-ID": req.correlationId,
			},
		});
		res.status(response.status).send(response.data);
	} catch (e) {
		logger.error(
			"error while creating new flow",
			{
				session_id: req.body.session_id,
				transaction_id: req.body.transaction_id,
				flow_id: req.body.flow_id,
			},
			e,
		);
		res.status(500).send(ERROR);
	}
};

export const updateFlow = async (req: Request, res: Response) => {
	const { session_id, flows } = req.body;
	try {
		await updateFlowService(session_id, flows, getLoggerMeta(req));
		res.send({ message: "flow updated." });
	} catch (e) {
		logger.error(
			"error while creating new flow",
			{
				session_id: req.body.session_id,
			},
			e,
		);
		res.status(500).send(ERROR);
	}
};

export const getActions = async (req: Request, res: Response) => {
	try {
		const { domain, version } = req.body;

		const response = await axios.get(
			`${
				process.env.MOCK_SERVICE as string
			}/${domain}/${version}/config/mock-actions`,
		);

		res.send(response.data);
	} catch (e) {
		console.error("Something went wrong while fetching actions: ", e);
		res.status(500).send("Something went wrong");
	}
};
