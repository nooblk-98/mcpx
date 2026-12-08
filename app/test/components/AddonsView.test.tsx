import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { AddonsView } from "../../src/renderer/views/addons/AddonsView";
import { urlForHost } from "../../src/renderer/views/addons/LibraryTab";
import { installApi, renderWithProviders, type TestApi } from "./helpers";

let api: TestApi;

const clickup = { id: "clickup", name: "ClickUp", description: "Tasks", category: "Project management", url: "https://mcp.clickup.com/mcp", sources: ["mcpx"] };
const cloudflare = { id: "cloudflare", name: "Cloudflare", description: "Cloudflare API", category: "Cloud", url: "https://mcp.cloudflare.com/mcp", sources: ["mcpx"] };
const builtIn = { id: "mcpx", url: "https://example.test/catalog.json", name: "mcpx catalog", builtIn: true, enabled: true, serverCount: 2, origin: "live" };

describe("Add-ons: MCP library", () => {
  beforeEach(() => {
    api = installApi((mock) => mock.mcpLibrary.browse.mockResolvedValue({ entries: [clickup, cloudflare], sources: [builtIn] }));
  });

  it("opens on the library with only MCP tabs", async () => {
    renderWithProviders(<AddonsView />);
    expect(screen.getByRole("tab", { name: /Library/, selected: true })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Installed/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Discover/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Skills/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Skill browser/ })).not.toBeInTheDocument();
    const list = await screen.findByRole("list", { name: "MCP library" });
    expect(within(list).getByText("ClickUp")).toBeInTheDocument();
    expect(within(list).getByText("Cloudflare")).toBeInTheDocument();
  });

  it("filters by search", async () => {
    renderWithProviders(<AddonsView />);
    await screen.findByRole("list", { name: "MCP library" });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search the library" }), { target: { value: "cloud" } });
    expect(screen.queryByText("ClickUp")).not.toBeInTheDocument();
    expect(screen.getByText("Cloudflare")).toBeInTheDocument();
  });

  it("installs a library server as a remote server", async () => {
    renderWithProviders(<AddonsView />);
    const list = await screen.findByRole("list", { name: "MCP library" });
    const row = within(list).getByText("ClickUp").closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Install" }));
    await waitFor(() => expect(api.servers.add).toHaveBeenCalledWith({ name: "clickup", spec: { transport: "http", url: "https://mcp.clickup.com/mcp" } }));
  });

  it("adds, toggles and lists library sources", async () => {
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Sources/ }));
    const sources = await screen.findByRole("list", { name: "Library sources" });
    expect(within(sources).getByText("Built-in")).toBeInTheDocument();
    fireEvent.click(within(sources).getByRole("switch", { name: "Use mcpx catalog" }));
    await waitFor(() => expect(api.mcpLibrary.setSourceEnabled).toHaveBeenCalledWith("mcpx", false));
    fireEvent.change(screen.getByRole("textbox", { name: "Add a source" }), { target: { value: "https://team.test/catalog.json" } });
    fireEvent.click(screen.getByRole("button", { name: "Add source" }));
    await waitFor(() => expect(api.mcpLibrary.addSource).toHaveBeenCalledWith("https://team.test/catalog.json"));
  });
});

describe("Add-ons: import / export", () => {
  it("previews an import and asks for missing values", async () => {
    api = installApi((mock) => {
      mock.share.import.mockImplementation(async (_dir: string, options?: { dryRun?: boolean }) => options?.dryRun
        ? { importedSkills: ["a"], importedPlugins: [], importedServers: ["linear"], missingInputs: ["LINEAR_API_KEY"] }
        : { importedSkills: ["a"], importedPlugins: [], importedServers: ["linear"], missingInputs: [] });
    });
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("button", { name: "Import / export environment" }));
    fireEvent.click(await screen.findByRole("button", { name: /Import from a folder/ }));
    const review = await screen.findByRole("dialog", { name: "Review import" });
    expect(within(review).getByText(/1 server, 1 skill/)).toBeInTheDocument();
    fireEvent.click(within(review).getByRole("button", { name: "Import" }));
    expect(await within(review).findByText("Required")).toBeInTheDocument();
    fireEvent.change(within(review).getByLabelText("LINEAR_API_KEY"), { target: { value: "lin_1" } });
    fireEvent.click(within(review).getByRole("button", { name: "Import" }));
    await waitFor(() => expect(api.share.import).toHaveBeenLastCalledWith("/Users/ana/src/api", { locked: true, inputs: { LINEAR_API_KEY: "lin_1" } }));
    expect(await screen.findByText("Imported 1 server, 1 skill.")).toBeInTheDocument();
  });

  it("clears a failed preview when the dialog is closed and reopened", async () => {
    api = installApi((mock) => {
      mock.share.import.mockRejectedValueOnce(new Error("No environment file in this folder"));
    });
    renderWithProviders(<AddonsView />);
    const trigger = screen.getByRole("button", { name: "Import / export environment" });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("button", { name: /Import from a folder/ }));
    const failed = await screen.findByRole("dialog", { name: "Import or export your environment" });
    expect(await within(failed).findByText("No environment file in this folder")).toBeInTheDocument();
    expect(within(failed).getByRole("button", { name: /Import from a folder/ })).toBeEnabled();

    fireEvent.click(within(failed).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    const reopened = await screen.findByRole("dialog", { name: "Import or export your environment" });
    expect(within(reopened).getByRole("button", { name: /Export to a folder/ })).toBeEnabled();
    expect(within(reopened).queryByText("No environment file in this folder")).not.toBeInTheDocument();

    api.app.selectDirectory.mockResolvedValueOnce(null);
    fireEvent.click(within(reopened).getByRole("button", { name: /Import from a folder/ }));
    await waitFor(() => expect(api.app.selectDirectory).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(reopened).getByRole("button", { name: /Import from a folder/ })).toBeEnabled());
    expect(screen.getByRole("dialog", { name: "Import or export your environment" })).toBeInTheDocument();
    expect(within(reopened).queryByText("No environment file in this folder")).not.toBeInTheDocument();
    expect(api.share.import).toHaveBeenCalledTimes(1);
    expect(api.share.import).toHaveBeenCalledWith("/Users/ana/src/api", { locked: true, dryRun: true });
    expect(api.share.export).not.toHaveBeenCalled();
  });
});

describe("Add-ons: self-hosted library servers", () => {
  const n8n = { id: "n8n", name: "n8n", description: "Workflows", category: "Automation", url: "https://your-n8n.example.com/mcp-server/http", hostPrompt: "Your n8n address", sources: ["mcpx"] };

  it("builds the server URL from the person's address", () => {
    expect(urlForHost(n8n.url, "n8n.acme.com")).toBe("https://n8n.acme.com/mcp-server/http");
    expect(urlForHost(n8n.url, "http://192.168.1.5:5678/")).toBe("http://192.168.1.5:5678/mcp-server/http");
    expect(urlForHost(n8n.url, "https://acme.com/n8n/")).toBe("https://acme.com/n8n/mcp-server/http");
    expect(() => urlForHost(n8n.url, "  ")).toThrow();
  });

  it("asks for the address before installing", async () => {
    api = installApi((mock) => mock.mcpLibrary.browse.mockResolvedValue({ entries: [n8n], sources: [builtIn] }));
    renderWithProviders(<AddonsView />);
    const list = await screen.findByRole("list", { name: "MCP library" });
    fireEvent.click(within(list).getByRole("button", { name: "Install…" }));
    fireEvent.change(within(list).getByRole("textbox", { name: "Your n8n address" }), { target: { value: "n8n.acme.com" } });
    fireEvent.click(within(list).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(api.servers.add).toHaveBeenCalledWith({ name: "n8n", spec: { transport: "http", url: "https://n8n.acme.com/mcp-server/http" } }));
  });
});

describe("Add-ons: local command library servers", () => {
  const openmausbot = { id: "openmausbot", name: "OpenMausBot", description: "Bots", category: "Automation", command: "openmausbot", args: ["mcp"], sources: ["mcpx"] };

  it("installs the entry as a stdio server", async () => {
    api = installApi((mock) => mock.mcpLibrary.browse.mockResolvedValue({ entries: [openmausbot], sources: [builtIn] }));
    renderWithProviders(<AddonsView />);
    const list = await screen.findByRole("list", { name: "MCP library" });
    expect(within(list).getByText("Bots · openmausbot mcp")).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: "Install" }));
    await waitFor(() => expect(api.servers.add).toHaveBeenCalledWith({ name: "openmausbot", spec: { transport: "stdio", command: "openmausbot", args: ["mcp"] } }));
  });
});
