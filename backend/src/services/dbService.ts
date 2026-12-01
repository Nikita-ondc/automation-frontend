import axios from "../utils/axios";
import axios2, { AxiosRequestConfig } from "axios";
import logger from "@ondc/automation-logger";
const DB_SERVICE = process.env.DB_SERVICE;
const DB_SERVICE_API_KEY = process.env.DB_SERVICE_API_KEY;

interface CreateUserPayload {
  githubId: string;
  participantId: string;
}

interface Flow {
  id: string;
  status: "PENDING" | "COMPLETED";
  payloads?: string[];
}

export const getPayloadForSessionId = async (payload_ids: string[]) => {
	try {
		const response = await axios.post(`${DB_SERVICE}/payload/ids`, {
			payload_ids: payload_ids,
		});

		if (!response.data.payloads.length) {
			throw new Error("No Payload found");
		}

		let filtetredPayloads: any[] = [];

		payload_ids.forEach((id) => {
			response.data.payloads.map((data: any) => {
				if (data.payloadId === id) {
					filtetredPayloads.push({
						req: data.jsonRequest,
						res: data.jsonResponse,
						signature: data.reqHeader,
					});
				}
			});
		});

		return filtetredPayloads;
	} catch (e: any) {
		logger.error("Error while fetching payload from db", { payload_ids }, e);
		throw new Error("Error while fetching payload from db");
	}
};

export const getReportForSessionId = async (sessionId: string) => {
	try {
		const response = await axios2.get(`${DB_SERVICE}/report/PW_${sessionId}`, {
			headers: {
				"x-api-key": DB_SERVICE_API_KEY,
			},
		});

		return response.data;
	} catch (e: any) {
		logger.error("Error while fetching report from db", { sessionId }, e);
		throw new Error("Error while fetching report from db");
	}
};

export const getSessionsForSubId = async (
  subId: string,
  npType: string,
  domain?: string,
  version?: string
) => {
  let config: AxiosRequestConfig = {
    method: "get",
    url: `${DB_SERVICE}/api/sessions/filter`,
    params: {
      np_type: npType,
      np_id: subId,
      ...(domain && { domain }),
      ...(version && { version }),
    },
    headers: {
      "Content-Type": "application/json",
      "x-api-key": DB_SERVICE_API_KEY,
    },
  };
  try {
    const response = await axios2.request(config);

		return response.data;
	} catch (e: any) {
		logger.error("Error while fetching report from db", { subId, npType }, e);
		throw new Error("Error while fetching report from db");
	}
};

export const getPayloadFromDomainVersionFromDb = async (
	domain: string,
	version: string,
	action: string,
	page: number = 1
) => {
	try {
		const response = await axios2.request({
			url: `${DB_SERVICE}/payload/stored/${domain}/${version}/${action}/${page}`,
			method: "get",
			headers: {
				"x-api-key": DB_SERVICE_API_KEY,
			},
		});
		logger.info("Fetched payload from db", { domain, version, page });
		return response.data;
	} catch (e: any) {
		logger.error(
			"Error while fetching payload from db",
			{ domain, version, page },
			e
		);
		throw new Error("Error while fetching payload from db");
	}
};

export const getUser = async (userData: CreateUserPayload) => {
  const config: AxiosRequestConfig = {
    method: "get",
    url: `${DB_SERVICE}/user/${userData.githubId}`,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": DB_SERVICE_API_KEY,
    },
  };

  try {
    const response = await axios.request(config);
    return response.data;
  } catch (e: any) {
    logger.error("Error fetching user in DB service", {
      userData,
      error: e.message,
    });
    throw new Error("Error fetching user in DB service");
  }
};

export const createUser = async (userData: CreateUserPayload) => {
  const config: AxiosRequestConfig = {
    method: "post",
    url: `${DB_SERVICE}/user`,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": DB_SERVICE_API_KEY,
    },
    data: userData,
  };

  try {
    const response = await axios.request(config);
    return response.data;
  } catch (e: any) {
    logger.error("Error creating user in DB service", {
      userData,
      error: e.message,
    });
    throw new Error("Error creating user in DB service");
  }
};

export const addFlowToSession = async (sessionId: string, flowData: Flow) => {
  const config: AxiosRequestConfig = {
    method: "post",
    url: `${DB_SERVICE}/api/sessions/flows/${sessionId}`,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": DB_SERVICE_API_KEY,
    },
    data: flowData,
  };

  try {
    const response = await axios.request(config);
    return response.data;
  } catch (e: any) {
    logger.error("Error while adding flow to session in DB", {
      sessionId,
      flowData,
      error: e.message,
    });
    throw new Error("Error while adding flow to session in DB");
  }
};

export const updateFlowInSession = async (sessionId: string, flow: Flow) => {
  const config: AxiosRequestConfig = {
    method: "put",
    url: `${DB_SERVICE}/api/sessions/flows/${sessionId}`,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": DB_SERVICE_API_KEY,
    },
    data: {
      flow, // matches your backend controller shape
    },
  };

  try {
    const response = await axios.request(config);
    return response.data;
  } catch (e: any) {
    logger.error("Error while updating flow in session", {
      sessionId,
      flow,
      error: e.message,
    });
    throw new Error("Error while updating flow in session");
  }
};

/** One setting whose value changed, by its Workbench name. */
export interface SettingChange {
  setting: string;
  previousValue: boolean;
  newValue: boolean;
}

export const saveSessionSettingsInDb = async (
  sessionId: string,
  data: {
    settings: Record<string, boolean>;
    changedBy?: string;
    changes: SettingChange[];
  },
) => {
  await axios2.post(
    `${DB_SERVICE}/api/sessions/${encodeURIComponent(sessionId)}/settings`,
    data,
    { headers: { "x-api-key": DB_SERVICE_API_KEY } },
  );
};

export const upsertSessionInDb = async (
  sessionId: string,
  data: {
    userId?: string;
    orgId?: string;
    npType?: string;
    npId?: string;
    usecaseId?: string,
    domain?: string;
    version?: string;
    settings?: Record<string, boolean>;
    // No `flowMap` here, on purpose. automation-db's `SessionDetails.flowMap` is a
    // per-flow verdict map (`flowId -> "PASS" | "FAIL"`) written solely by the report
    // service. This BFF has no verdicts to report, and the field it would naturally
    // reach for — `SessionCache.flowMap` — is `flowId -> transactionId`, an entirely
    // different thing. Leaving this un-declared turns that mix-up into a compile error.
  }
) => {
  const config: AxiosRequestConfig = {
    method: "post",
    url: `${DB_SERVICE}/api/sessions/upsert`,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": DB_SERVICE_API_KEY,
    },
    data: { sessionId, ...data },
  };

  try {
    const response = await axios2.request(config);
    return response.data;
  } catch (e: any) {
    logger.error("Error upserting session in DB", {
      sessionId,
      data,
      error: e.message,
      status: e.response?.status,
      responseData: e.response?.data,
    });
    throw new Error("Error upserting session in DB");
  }
};

export const getPayloadsBySessionId = async (sessionId: string) => {
  const config: AxiosRequestConfig = {
    method: "get",
    url: `${DB_SERVICE}/api/sessions/payload/${sessionId}`,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": DB_SERVICE_API_KEY,
    },
  };

  try {
    const response = await axios2.request(config);
    return response.data;
  } catch (e: any) {
    logger.error("Error fetching payloads for session", { sessionId, error: e.message });
    throw new Error("Error fetching payloads for session");
  }
};

/**
 * The session's own raw record — unfiltered, unlike the Portal API's
 * deliberately narrow field-select. Used for the 2 things that select leaves
 * out: `flowMap` (the verdict map, `flowId -> "PASS" | "FAIL"`, written only by
 * the report service once a report has actually been generated) and the
 * session's own stored `orgId`, so a caller that only has a `sessionId` (e.g.
 * the Flow Testing page, which is never handed an org id) can still look up
 * the one org-scoped session-progress endpoint without needing it passed in.
 */
export const getRawSession = async (
  sessionId: string
): Promise<{
  flowMap: Record<string, "PASS" | "FAIL">;
  flowSummary: Record<string, { total: number; completed: number }> | null;
  orgId?: string;
} | null> => {
  const config: AxiosRequestConfig = {
    method: "get",
    url: `${DB_SERVICE}/api/sessions/${encodeURIComponent(sessionId)}`,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": DB_SERVICE_API_KEY,
    },
  };

  try {
    const response = await axios2.request(config);
    return {
      flowMap: response.data?.flowMap ?? {},
      flowSummary: response.data?.flowSummary ?? null,
      orgId: response.data?.orgId,
    };
  } catch (e: any) {
    if (e.response?.status === 404) return null;
    logger.error("Error fetching raw session", { sessionId, error: e.message });
    throw new Error("Error fetching raw session");
  }
};

export const getSubscriberUrlsByUserId = async (userId: string): Promise<string[]> => {
  const config: AxiosRequestConfig = {
    method: "get",
    url: `${DB_SERVICE}/api/sessions/subscriber-urls/${userId}`,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": DB_SERVICE_API_KEY,
    },
  };

  try {
    const response = await axios2.request(config);
    return response.data?.subscriberUrls ?? [];
  } catch (e: any) {
    logger.error("Error fetching subscriber URLs by userId", { userId, error: e.message });
    throw new Error("Error fetching subscriber URLs by userId");
  }
};
