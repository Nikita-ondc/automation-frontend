import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { ChevronLeft, Clock, FileText, Gauge, Globe, Hash, ListChecks, Play } from "lucide-react";
import Alert from "@components/Shadcn/Alert";
import { Badge } from "@components/Shadcn/Badge";
import { Button } from "@components/Shadcn/Button";
import { ComboBox } from "@components/Shadcn/ComboBox";
import Spinner from "@components/Shadcn/Spinner";
import { TextField } from "@components/Shadcn/TextField";
import { useAuth } from "@hooks/useAuth";
import { openReportInNewTab } from "@utils/generic-utils";
import { OrganisationField, useOrganisationOptions } from "@pages/scenario/OrganisationField";
import { FIELD_TOOLTIPS } from "@pages/scenario/fieldTooltips";
import { getScenarioDomainLabel, sortedDomainOptions } from "@pages/scenario/constants";
import {
    IConfigDetailPanelProps,
    IConfigField,
    IDomainVersionWithUsecase,
    IScenarioFormData,
} from "@pages/scenario/types";
import { useAppDispatch, useAppSelector } from "@store/hooks";
import { setConfigFillDraft, type ScenarioFormDraft } from "@store/slices/scenarioDraftSlice";
import {
    useLazyGetReportQuery,
    useLazyGetSessionsForConfigQuery,
    type IConfigSession,
} from "@store/api";
import { isTestingSubscriberUrl, testingPairSessions } from "@pages/scenario/testingSubscriber";

/** "2026-12-01T06:28:09.921Z" -> "1 Dec 2026, 11:58 am" in the viewer's own timezone. */
const formatSessionDate = (iso: string): string =>
    new Date(iso).toLocaleString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
    });

const ROLE_OPTIONS = [
    { label: "Buyer App", value: "BAP" },
    { label: "Seller App", value: "BPP" },
];
const roleLabel = (value: string) => ROLE_OPTIONS.find((o) => o.value === value)?.label ?? value;

/** One read-only fact in the detail header: the value on top, its label beneath. */
const HeaderFact = ({
    label,
    value,
    icon: Icon,
    withDivider,
}: {
    label: string;
    value: string;
    icon?: typeof Globe;
    withDivider: boolean;
}) => (
    <div
        data-testid="locked-row"
        className={
            "flex min-w-0 max-w-[16rem] flex-col gap-0.5" +
            (withDivider ? " border-l border-n-30 pl-5 dark:border-border-default" : "")
        }
    >
        <span className="flex min-w-0 items-center gap-1.5 text-body-1 font-semibold text-text-primary">
            {Icon ? (
                <Icon className="size-3.5 shrink-0 text-text-secondary" aria-hidden="true" />
            ) : null}
            <span className="truncate" title={value}>
                {value}
            </span>
        </span>
        <span className="text-caption-1 text-text-secondary">{label}</span>
    </div>
);

/**
 * Right side of the split view: the picked config. Known details are read-only;
 * anything missing (or not supported by Workbench) is asked for right here, for
 * this launch only. The config's past sessions back two lists: every report
 * ("View reports"), and a resume-or-start list that Launch opens before creating
 * a session the same way the form does.
 */
export const ConfigDetailPanel = ({
    item,
    domains,
    isSubmitting,
    onLaunch,
    onBack,
}: IConfigDetailPanelProps) => {
    const { user } = useAuth();
    const orgOptions = useOrganisationOptions();
    // The organisation is fixed when the config's own one is the user's, or when the
    // user has only one (asking would offer a single choice). Otherwise they pick.
    const isConfigOrgMine =
        !!item.data.orgId && orgOptions.some((o) => o.value === item.data.orgId);
    const lockedOrgId = isConfigOrgMine
        ? item.data.orgId
        : orgOptions.length === 1
          ? orgOptions[0].value
          : "";
    const isOrgLocked = !!lockedOrgId;
    const needsOrgPick = orgOptions.length > 1 && !isOrgLocked;
    const isMissing = (field: IConfigField) => item.missingFields.includes(field);

    const dispatch = useAppDispatch();
    const persistedFill = useAppSelector((s) => s.scenarioDraft.fillByConfig[item.id]);

    // Version and use case are always inputs now, so pre-fill them from the config's
    // own values when those are actually in Workbench's list (saved configs); NP Portal
    // configs come blank. A saved draft (from a refresh) always wins. Other missing
    // fields start empty so an unsupported value is never pre-picked.
    const initialValues = useMemo<IScenarioFormData>(() => {
        const draft: ScenarioFormDraft = persistedFill ?? {};
        const hasDraft = !!persistedFill;
        const fromDraft = (field: keyof IScenarioFormData) =>
            typeof draft[field] === "string" ? draft[field] : "";

        const domainEntry = domains.find((d) => d.key === item.data.domain);
        const domainVersions =
            (domainEntry?.version as IDomainVersionWithUsecase[] | undefined) ?? [];
        const validVersion = domainVersions.some((v) => v.key === item.data.version)
            ? (item.data.version ?? "")
            : "";
        const validUsecase = domainVersions
            .find((v) => v.key === validVersion)
            ?.usecase?.includes(item.data.usecaseId ?? "")
            ? (item.data.usecaseId ?? "")
            : "";

        const values: IScenarioFormData = {
            ...item.data,
            env: item.data.env || "PRE-PRODUCTION",
            orgId: isOrgLocked ? lockedOrgId : fromDraft("orgId"),
            version: hasDraft ? fromDraft("version") : validVersion,
            usecaseId: hasDraft ? fromDraft("usecaseId") : validUsecase,
        };
        // Any other unsupported/empty detail (domain, app type, URL) starts blank.
        item.missingFields.forEach((field) => {
            if (field === "version" || field === "usecaseId") return;
            values[field] = hasDraft ? fromDraft(field) : "";
        });
        return values;
    }, [item, domains, lockedOrgId, isOrgLocked, persistedFill]);

    const { control, handleSubmit, watch, setValue } = useForm<IScenarioFormData>({
        defaultValues: initialValues,
        mode: "onBlur",
    });
    const values = watch();
    const effectiveOrgId = isOrgLocked ? lockedOrgId : values.orgId;

    // Past sessions can only be looked up once every identity field (the same 6
    // things Launch itself needs) is known — before that there's nothing precise.
    const identityComplete = Boolean(
        values.subscriberUrl &&
        values.domain &&
        values.version &&
        values.usecaseId &&
        values.npType &&
        effectiveOrgId
    );
    const [triggerGetReport, { isFetching: isOpeningReport }] = useLazyGetReportQuery();

    // A `https://testing` config never has a session stored under that URL: one
    // launch creates a buyer + seller pair under the real mock endpoints, so look
    // up exactly those two. Any other config is looked up as itself.
    const isTestingConfig = isTestingSubscriberUrl(values.subscriberUrl ?? "");
    const lookupSides = useMemo(
        () =>
            isTestingConfig
                ? testingPairSessions(values.domain, values.version)
                : [{ npType: values.npType, subscriberUrl: values.subscriberUrl }],
        [isTestingConfig, values.domain, values.version, values.npType, values.subscriberUrl]
    );

    // Which body this panel shows right now: the fill-in form, the "View reports"
    // list (every session with a saved report), or the Launch resume list (every
    // still-active session). All three share one component so the "← Back"
    // affordance and the header above never have to be rebuilt per view.
    const [panelView, setPanelView] = useState<"form" | "reports" | "sessions">("form");

    // Every session for this config, newest first — the one source for both
    // lists. Fetched each time a list opens, so it includes sessions made since.
    const [triggerGetSessions] = useLazyGetSessionsForConfigQuery();
    const [configSessions, setConfigSessions] = useState<IConfigSession[]>([]);
    const [isLoadingSessions, setIsLoadingSessions] = useState(false);
    useEffect(() => {
        if (panelView === "form" || !identityComplete) return;
        let cancelled = false;
        setIsLoadingSessions(true);
        Promise.all(
            lookupSides.map((side) =>
                triggerGetSessions(
                    {
                        subscriberUrl: side.subscriberUrl,
                        npType: side.npType,
                        domain: values.domain,
                        version: values.version,
                        usecaseId: values.usecaseId,
                        orgId: effectiveOrgId as string,
                    },
                    true
                )
                    .unwrap()
                    .then((res) => res.sessions)
                    .catch(() => [] as IConfigSession[])
            )
        ).then((lists) => {
            if (cancelled) return;
            setConfigSessions(lists.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
            setIsLoadingSessions(false);
        });
        return () => {
            cancelled = true;
        };
    }, [
        panelView,
        identityComplete,
        lookupSides,
        values.domain,
        values.version,
        values.usecaseId,
        effectiveOrgId,
        triggerGetSessions,
    ]);

    const handleViewReport = async (sessionId: string) => {
        try {
            const report = await triggerGetReport({ sessionId }).unwrap();
            if (!report?.data) {
                toast.error("Report not available");
                return;
            }
            openReportInNewTab(report.data, sessionId);
        } catch {
            toast.error("Report not available");
        }
    };

    // Reopens a session as the side it was created for — the same URL a fresh
    // launch opens. For a testing pair that is its own endpoint and role.
    const sessionResumeUrl = (session: IConfigSession): string =>
        `${window.location.origin}/flow-testing?sessionId=${session.sessionId}&subscriberUrl=${encodeURIComponent(session.npId)}&role=${session.npType}`;

    const reportSessions = configSessions.filter((s) => s.reportExists);
    const activeSessions = configSessions.filter((s) => s.status === "active");

    // Save every change so a refresh keeps what was typed here (persisted, no backend).
    useEffect(() => {
        const sub = watch((v) =>
            dispatch(
                setConfigFillDraft({ configId: item.id, values: v as unknown as ScenarioFormDraft })
            )
        );
        return () => sub.unsubscribe();
    }, [watch, item.id, dispatch]);

    const versionOptions = useMemo(() => {
        const domain = domains.find((d) => d.key === values.domain);
        return (
            (domain?.version as IDomainVersionWithUsecase[] | undefined)?.map((v) => v.key) ?? []
        );
    }, [domains, values.domain]);

    const usecaseOptions = useMemo(() => {
        const domain = domains.find((d) => d.key === values.domain);
        const versions = (domain?.version as IDomainVersionWithUsecase[] | undefined) ?? [];
        return versions.find((v) => v.key === values.version)?.usecase ?? [];
    }, [domains, values.domain, values.version]);

    // A required dropdown with exactly one choice is filled in and locked
    // (shown prefilled, can't be opened or changed, no dropdown arrow).
    useEffect(() => {
        if (versionOptions.length === 1 && !values.version) {
            setValue("version", versionOptions[0], { shouldValidate: true });
        }
    }, [versionOptions, values.version, setValue]);
    useEffect(() => {
        if (usecaseOptions.length === 1 && !values.usecaseId) {
            setValue("usecaseId", usecaseOptions[0], { shouldValidate: true });
        }
    }, [usecaseOptions, values.usecaseId, setValue]);

    // Version and use case must always be chosen; add any other detail the config is
    // missing, plus the organisation when one has to be picked.
    const requiredFields = Array.from(
        new Set<IConfigField>([...item.missingFields, "version", "usecaseId"])
    );
    const stillMissing = [
        ...requiredFields.filter((field) => !values[field]),
        ...(needsOrgPick && !values.orgId ? ["orgId"] : []),
    ];
    const isReady = stillMissing.length === 0;

    // Title: friendly domain label (which already carries the short code), no version.
    const title = getScenarioDomainLabel(values.domain || item.data.domain) || "Config";
    // The exact ONDC domain code, shown next to the friendly title.
    const domainCode = values.domain || item.data.domain;

    // Read-only facts shown under the title: subscriber URL and role (the organisation
    // is already chosen in the top bar, so it isn't repeated here).
    const headerFacts = [
        !isMissing("subscriberUrl") && item.data.subscriberUrl
            ? { label: "Subscriber URL", value: item.data.subscriberUrl, icon: Globe }
            : null,
        !isMissing("npType") && item.data.npType
            ? { label: "Role", value: roleLabel(item.data.npType) }
            : null,
    ].filter(Boolean) as { label: string; value: string; icon?: typeof Globe }[];

    const onSubmit = async (formValues: IScenarioFormData) => {
        await onLaunch({
            ...initialValues,
            ...formValues,
            orgId: (isOrgLocked ? lockedOrgId : formValues.orgId) || undefined,
        });
        // onLaunch navigates away on success; if it didn't (e.g. the create call
        // failed and the caller swallowed the error), land back on the form
        // instead of leaving the sessions list showing a now-stale "Start new
        // session" action.
        setPanelView("form");
    };

    return (
        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col">
            <div className="flex flex-col gap-4 border-b border-n-30 px-5 py-5 sm:px-6 lg:flex-row lg:items-start lg:justify-between dark:border-border-default">
                <div className="min-w-0 space-y-2">
                    {onBack ? (
                        <Button
                            type="button"
                            variant="link"
                            className="h-auto gap-1 px-0 lg:hidden"
                            onClick={onBack}
                        >
                            <ChevronLeft className="size-4" aria-hidden="true" />
                            All configs
                        </Button>
                    ) : null}
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                        <h2 className="break-words text-h6 font-bold text-text-primary">{title}</h2>
                        {domainCode ? (
                            <span className="text-body-2 font-semibold text-text-secondary">
                                {domainCode}
                            </span>
                        ) : null}
                    </div>
                    {headerFacts.length > 0 ? (
                        <div className="flex flex-wrap items-start gap-x-9 gap-y-2 pt-4">
                            {headerFacts.map((fact, i) => (
                                <HeaderFact
                                    key={fact.label}
                                    label={fact.label}
                                    value={fact.value}
                                    icon={fact.icon}
                                    withDivider={i > 0}
                                />
                            ))}
                        </div>
                    ) : null}
                </div>
                {user && panelView === "form" && identityComplete ? (
                    <Button
                        type="button"
                        variant="outline"
                        size="lg"
                        className="h-11 shrink-0 gap-2"
                        onClick={() => setPanelView("reports")}
                    >
                        <ListChecks className="size-4" aria-hidden="true" />
                        View reports
                    </Button>
                ) : null}
            </div>

            {panelView === "reports" ? (
                <SessionsListSection
                    title="Reports for this config"
                    emptyMessage="No reports yet for this config."
                    isLoading={isLoadingSessions}
                    sessions={reportSessions}
                    onBack={() => setPanelView("form")}
                    showSide={isTestingConfig}
                    renderAction={(session) => (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="gap-2"
                            disabled={isOpeningReport}
                            onClick={() => handleViewReport(session.sessionId)}
                        >
                            <FileText className="size-3.5" aria-hidden="true" />
                            View report
                        </Button>
                    )}
                />
            ) : panelView === "sessions" ? (
                <SessionsListSection
                    title="Resume a session"
                    emptyMessage="No active sessions for this config yet."
                    isLoading={isLoadingSessions}
                    sessions={activeSessions}
                    onBack={() => setPanelView("form")}
                    showSide={isTestingConfig}
                    renderAction={(session) => (
                        <Button
                            type="button"
                            size="sm"
                            className="gap-2"
                            onClick={() => {
                                window.location.href = sessionResumeUrl(session);
                            }}
                        >
                            Resume
                        </Button>
                    )}
                    footer={
                        <Button
                            type="submit"
                            size="lg"
                            className="h-11 gap-2"
                            disabled={isSubmitting}
                        >
                            <Play className="size-4" aria-hidden="true" />
                            {isSubmitting ? "Launching..." : "Start new session"}
                        </Button>
                    }
                />
            ) : (
                <>
                    <div className="space-y-5 px-5 py-5 sm:px-6">
                        {isReady ? (
                            <Alert
                                variant="success"
                                className="py-2 dark:border-success-800 dark:bg-success-800/30 dark:text-success-200"
                                message="Ready to launch"
                                description="Everything needed for this scenario is filled in."
                            />
                        ) : (
                            <Alert
                                variant="warning"
                                className="py-2 dark:border-alert-800 dark:bg-alert-800/30 dark:text-alert-200"
                                message={`${stillMissing.length} ${stillMissing.length === 1 ? "detail" : "details"} to fill before launch`}
                            />
                        )}

                        {/* Version and use case are always asked for here; any detail the config
                    is missing (org, app type, URL, domain) is added only when needed. An
                    odd last field spans the full row. */}
                        <div
                            data-testid="fill-in-section"
                            className="grid items-start gap-x-6 gap-y-4 sm:grid-cols-2 sm:[&>*:last-child:nth-child(odd)]:col-span-2"
                        >
                            {needsOrgPick ? (
                                <OrganisationField control={control} name="orgId" floatingLabel />
                            ) : null}
                            {isMissing("npType") ? (
                                <ComboBox
                                    control={control}
                                    name="npType"
                                    label="App type"
                                    floatingLabel
                                    tooltip={FIELD_TOOLTIPS.role}
                                    options={ROLE_OPTIONS}
                                    placeholder="Select app type"
                                    required
                                />
                            ) : null}
                            {isMissing("subscriberUrl") ? (
                                <TextField
                                    control={control}
                                    name="subscriberUrl"
                                    label="Subscriber URL"
                                    floatingLabel
                                    tooltip={FIELD_TOOLTIPS.subscriberUrl}
                                    required
                                    placeholder="https://example.com"
                                    rules={{
                                        pattern: {
                                            value: /^https?:\/\/.+/i,
                                            message: "URL must start with http:// or https://",
                                        },
                                    }}
                                />
                            ) : null}
                            {isMissing("domain") ? (
                                <ComboBox
                                    control={control}
                                    name="domain"
                                    label="Domain"
                                    floatingLabel
                                    tooltip={FIELD_TOOLTIPS.domain}
                                    options={sortedDomainOptions(domains)}
                                    placeholder="Select domain"
                                    required
                                    onValueChange={() => {
                                        setValue("version", "");
                                        setValue("usecaseId", "");
                                    }}
                                />
                            ) : null}
                            <ComboBox
                                control={control}
                                name="version"
                                label="Version"
                                floatingLabel
                                tooltip={FIELD_TOOLTIPS.version}
                                options={versionOptions}
                                placeholder="Select version"
                                required
                                disabled={!values.domain || versionOptions.length === 1}
                                onValueChange={() => setValue("usecaseId", "")}
                            />
                            <ComboBox
                                control={control}
                                name="usecaseId"
                                label="Use case"
                                floatingLabel
                                tooltip={FIELD_TOOLTIPS.usecase}
                                options={usecaseOptions}
                                placeholder="Select use case"
                                required
                                disabled={!values.version || usecaseOptions.length === 1}
                            />
                        </div>
                    </div>

                    <div className="flex justify-end px-5 pb-5 pt-1 sm:px-6">
                        <Button
                            type="button"
                            size="lg"
                            className="h-11 gap-2"
                            disabled={isSubmitting || !isReady}
                            onClick={() => setPanelView("sessions")}
                        >
                            <Play className="size-4" aria-hidden="true" />
                            Launch
                        </Button>
                    </div>
                </>
            )}
        </form>
    );
};

/** The session's score, as Activity history shows it; null until its report exists. */
const reportablePct = (session: IConfigSession): number | null => {
    const entry = session.flowSummary?.REPORTABLE;
    return entry && entry.total > 0 ? Math.round((entry.completed / entry.total) * 100) : null;
};

/** One labelled detail on a session card: a small icon + label, the value beneath. */
const SessionFact = ({
    icon: Icon,
    label,
    children,
}: {
    icon: typeof Clock;
    label: string;
    children: ReactNode;
}) => (
    <div className="flex min-w-0 flex-col gap-1">
        <dt className="flex items-center gap-1.5 text-caption-1 font-medium uppercase tracking-wide text-text-secondary">
            <Icon className="size-3.5 shrink-0" aria-hidden="true" />
            {label}
        </dt>
        <dd className="min-w-0 text-body-2 font-semibold text-text-primary">{children}</dd>
    </div>
);

/**
 * Shared body for the "View reports" and "Launch" sub-views: a back button, a
 * list of session cards (newest first, each with one caller-supplied action),
 * and an optional footer action (only Launch's resume view needs one, for
 * "Start new session"). One component so both lists stay visually identical.
 */
const SessionsListSection = ({
    title,
    emptyMessage,
    isLoading,
    sessions,
    onBack,
    renderAction,
    footer,
    // A `https://testing` config's list mixes its buyer and seller sessions,
    // created seconds apart — only the side tells two such cards apart.
    showSide = false,
}: {
    title: string;
    emptyMessage: string;
    isLoading: boolean;
    sessions: IConfigSession[];
    onBack: () => void;
    renderAction: (session: IConfigSession) => ReactNode;
    footer?: ReactNode;
    showSide?: boolean;
}) => (
    <div className="flex flex-col">
        <div className="flex items-center gap-3 border-b border-n-30 px-5 py-4 sm:px-6 dark:border-border-default">
            <Button type="button" variant="link" className="h-auto gap-1 px-0" onClick={onBack}>
                <ChevronLeft className="size-4" aria-hidden="true" />
                Back
            </Button>
            <h3 className="text-body-1 font-semibold text-text-primary">{title}</h3>
        </div>
        <div className="space-y-4 px-5 py-5 sm:px-6">
            {isLoading ? (
                <div className="flex justify-center py-8">
                    <Spinner className="size-6" />
                </div>
            ) : sessions.length === 0 ? (
                <p className="py-4 text-center text-body-2 text-text-secondary">{emptyMessage}</p>
            ) : (
                sessions.map((session, index) => {
                    const pct = reportablePct(session);
                    // Each list counts its own cards, oldest = 1; the list is newest-first.
                    const sessionNumber = sessions.length - index;
                    return (
                        <article
                            key={session.sessionId}
                            data-testid="session-card"
                            className="overflow-hidden rounded-xl border border-n-30 bg-n-0 dark:border-border-default dark:bg-surface-elevated"
                        >
                            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-n-30 bg-brand-light/40 px-5 py-3 dark:border-border-default dark:bg-surface-muted">
                                <div className="flex items-center gap-2">
                                    <h4 className="text-body-1 font-bold text-text-primary">
                                        Session {sessionNumber}
                                    </h4>
                                    {showSide ? (
                                        <Badge variant="outline">{roleLabel(session.npType)}</Badge>
                                    ) : null}
                                </div>
                                {renderAction(session)}
                            </header>
                            <dl className="grid gap-x-8 gap-y-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
                                <SessionFact icon={Hash} label="Session ID">
                                    <span className="block truncate font-mono font-regular">
                                        {session.sessionId}
                                    </span>
                                </SessionFact>
                                <SessionFact icon={Clock} label="Last updated">
                                    {formatSessionDate(session.lastActivityAt)}
                                </SessionFact>
                                <SessionFact icon={Gauge} label="Pass rate">
                                    {pct === null ? "—" : `${pct}%`}
                                </SessionFact>
                            </dl>
                        </article>
                    );
                })
            )}
        </div>
        {footer ? <div className="flex justify-end px-5 pb-5 pt-1 sm:px-6">{footer}</div> : null}
    </div>
);
