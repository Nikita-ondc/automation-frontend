import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import type { ReactElement } from "react";
import scenarioDraftSlice from "@store/slices/scenarioDraftSlice";
import type { IDomain } from "@pages/schema-validation/types";
import NewSessionForm from "@pages/scenario/NewSessionForm";

// constants.ts reads import.meta, which Jest cannot parse.
jest.mock("@pages/scenario/constants", () => ({
    getScenarioDomainLabel: (key: string) => key,
    sortedDomainOptions: (domains: { key: string }[]) =>
        domains.map((d) => ({ value: d.key, label: d.key })),
    DEFAULT_VALUES: {
        subscriberUrl: "",
        domain: "",
        version: "",
        usecaseId: "",
        npType: "BAP",
        env: "PRE-PRODUCTION",
        orgId: "",
        config: "",
        configName: "",
    },
}));
jest.mock("@hooks/useAuth", () => ({ useAuth: () => ({ user: { username: "25716" } }) }));
let mockActiveOrganisation: { organisationId: string; organisationName: string } | undefined;
jest.mock("@hooks/useActiveOrganisation", () => ({
    useActiveOrganisation: () => ({
        organisations: mockActiveOrganisation ? [mockActiveOrganisation] : [],
        activeOrganisation: mockActiveOrganisation,
        needsChoice: false,
        setActiveOrganisation: jest.fn(),
    }),
    organisationLabel: () => "",
}));
jest.mock("react-router-dom", () => ({ useNavigate: () => jest.fn() }));
jest.mock("@constants/routes", () => ({ ROUTES: {} }));

const DOMAINS = [
    { key: "ONDC:RET10", version: [{ key: "1.2.5", usecase: ["GROCERY"] }] },
] as unknown as IDomain[];

const renderForm = (props: { existingConfigNames?: string[]; onSaveConfig?: jest.Mock } = {}) => {
    const onSaveConfig = props.onSaveConfig ?? jest.fn().mockResolvedValue(true);
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    const store = configureStore({ reducer: { scenarioDraft: scenarioDraftSlice.reducer } });
    const ui: ReactElement = (
        <Provider store={store}>
            <NewSessionForm
                domains={DOMAINS}
                onSubmit={onSubmit}
                canSaveConfig
                existingConfigNames={props.existingConfigNames ?? ["taken"]}
                onSaveConfig={onSaveConfig}
            />
        </Provider>
    );
    render(ui);
    return { onSaveConfig, onSubmit };
};

const fillDetails = async () => {
    await userEvent.type(
        screen.getByRole("textbox", { name: /^Subscriber URL/ }),
        "https://shop.example.com/ondc"
    );
    await userEvent.click(screen.getByRole("combobox", { name: /^Domain/ }));
    await userEvent.click(await screen.findByRole("option", { name: "ONDC:RET10" }));
    // Its one version and one use case fill themselves in.
    await waitFor(() =>
        expect(screen.getByRole("combobox", { name: /^Use case/ })).toHaveValue("GROCERY")
    );
};

const nameBox = () => screen.getByRole("textbox", { name: /Config name/ });

describe("New session form: Save config", () => {
    it("saves the filled-in details under the typed name, and keeps the form for more", async () => {
        const { onSaveConfig, onSubmit } = renderForm();
        await fillDetails();
        await userEvent.type(nameBox(), "  My-Shop_1.0  ");
        await userEvent.click(screen.getByRole("button", { name: "Save config" }));

        await waitFor(() => expect(onSaveConfig).toHaveBeenCalledTimes(1));
        expect(onSaveConfig).toHaveBeenCalledWith(
            "My-Shop_1.0",
            expect.objectContaining({
                subscriberUrl: "https://shop.example.com/ondc",
                domain: "ONDC:RET10",
                version: "1.2.5",
                usecaseId: "GROCERY",
                npType: "BAP",
                env: "PRE-PRODUCTION",
            }),
            { quiet: false }
        );
        // Saving is not launching.
        expect(onSubmit).not.toHaveBeenCalled();
        // The name is cleared so the next save needs a new one; the details stay.
        await waitFor(() => expect(nameBox()).toHaveValue(""));
        expect(screen.getByRole("textbox", { name: /^Subscriber URL/ })).not.toHaveValue("");
    });

    it("keeps the name when the save fails, so the user can retry", async () => {
        const { onSaveConfig } = renderForm({
            onSaveConfig: jest.fn().mockResolvedValue(false),
        });
        await fillDetails();
        await userEvent.type(nameBox(), "retry-me");
        await userEvent.click(screen.getByRole("button", { name: "Save config" }));

        await waitFor(() => expect(onSaveConfig).toHaveBeenCalledTimes(1));
        expect(nameBox()).toHaveValue("retry-me");
    });

    it.each([
        ["", /Field required/],
        ["a/b", /Start with a letter or number/],
        ["TAKEN", /already exists/],
    ])("refuses the name %p and says why", async (name, message) => {
        const { onSaveConfig } = renderForm();
        await fillDetails();
        if (name) await userEvent.type(nameBox(), name);
        await userEvent.click(screen.getByRole("button", { name: "Save config" }));

        expect(await screen.findByText(message)).toBeInTheDocument();
        expect(onSaveConfig).not.toHaveBeenCalled();
    });

    it("clears the name's error as soon as the user edits it", async () => {
        renderForm();
        await fillDetails();
        await userEvent.click(screen.getByRole("button", { name: "Save config" }));
        expect(await screen.findByText(/Field required/)).toBeInTheDocument();

        await userEvent.type(nameBox(), "x");
        await waitFor(() => expect(screen.queryByText(/Field required/)).not.toBeInTheDocument());
    });

    it("won't save while required details are missing", async () => {
        const { onSaveConfig } = renderForm();
        await userEvent.type(nameBox(), "no-details");
        await userEvent.click(screen.getByRole("button", { name: "Save config" }));

        expect(await screen.findAllByText("Field required")).not.toHaveLength(0);
        expect(onSaveConfig).not.toHaveBeenCalled();
    });

    it("needs a config name for Submit too, then saves the config and launches", async () => {
        const { onSaveConfig, onSubmit } = renderForm();
        await fillDetails();
        await userEvent.click(screen.getByRole("button", { name: "Submit" }));
        expect(await screen.findByText(/Field required/)).toBeInTheDocument();
        expect(onSubmit).not.toHaveBeenCalled();

        await userEvent.type(nameBox(), "launch-and-save");
        await userEvent.click(screen.getByRole("button", { name: "Submit" }));
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect(onSaveConfig).toHaveBeenCalledTimes(1);
        expect(onSaveConfig).toHaveBeenCalledWith(
            "launch-and-save",
            expect.objectContaining({
                subscriberUrl: "https://shop.example.com/ondc",
                domain: "ONDC:RET10",
                version: "1.2.5",
                usecaseId: "GROCERY",
                npType: "BAP",
            }),
            { quiet: true }
        );
        expect(screen.queryByText(/saved/i)).not.toBeInTheDocument();
        // Saved before the session starts.
        expect(onSaveConfig.mock.invocationCallOrder[0]).toBeLessThan(
            onSubmit.mock.invocationCallOrder[0]
        );
    });

    it("won't launch on Submit when the config name is already taken", async () => {
        const { onSaveConfig, onSubmit } = renderForm();
        await fillDetails();
        await userEvent.type(nameBox(), "Taken");
        await userEvent.click(screen.getByRole("button", { name: "Submit" }));

        expect(await screen.findByText(/already exists/)).toBeInTheDocument();
        expect(onSaveConfig).not.toHaveBeenCalled();
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it("still launches on Submit when saving the config fails", async () => {
        const { onSaveConfig, onSubmit } = renderForm({
            onSaveConfig: jest.fn().mockResolvedValue(false),
        });
        await fillDetails();
        await userEvent.type(nameBox(), "save-fails");
        await userEvent.click(screen.getByRole("button", { name: "Submit" }));

        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect(onSaveConfig).toHaveBeenCalledTimes(1);
    });

    it("saves and launches with the organisation picked after login", async () => {
        mockActiveOrganisation = { organisationId: "11899", organisationName: "UAT_1 Org" };
        try {
            const { onSaveConfig, onSubmit } = renderForm();
            await fillDetails();
            await userEvent.type(nameBox(), "with-org");
            await userEvent.click(screen.getByRole("button", { name: "Submit" }));

            await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
            expect(onSaveConfig.mock.calls[0][1]).toEqual(
                expect.objectContaining({ orgId: "11899" })
            );
            expect(onSubmit.mock.calls[0][0]).toEqual(expect.objectContaining({ orgId: "11899" }));
        } finally {
            mockActiveOrganisation = undefined;
        }
    });
});
