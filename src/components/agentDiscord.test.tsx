// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { api } from "../lib/api";
import { AgentDiscord } from "./agentDiscord";
import { ToastProvider } from "./toast";

vi.mock("../lib/api", () => ({
  api: { get: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() },
  ApiError: class ApiError extends Error {},
}));

it("saves a bot for the selected agent, clears its token and can disconnect it", async () => {
  const path = "/agents/agent-two/discord";
  let settings: { binding: object | null } = { binding: null };
  vi.mocked(api.get).mockImplementation(async () => settings);
  vi.mocked(api.put).mockImplementation(async () => {
    settings = { binding: { bot_name: "Second Bot", discord_user_id: "104", discord_channel_id: "", status: "connected" } };
    return settings;
  });
  vi.mocked(api.patch).mockImplementation(async (_path, body) => {
    settings = { binding: { ...settings.binding, ...(body as object) } };
    return settings;
  });
  vi.mocked(api.del).mockImplementation(async () => {
    settings = { binding: null };
    return settings;
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);

  const type = (input: HTMLInputElement, value: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const button = (area: ParentNode, label: string) =>
    [...area.querySelectorAll("button")].find((element) => element.textContent?.trim() === label)!;

  try {
    await act(async () => {
      root.render(<ToastProvider><AgentDiscord agentId="agent-two" /></ToastProvider>);
    });
    expect(api.get).toHaveBeenCalledWith(path);
    const token = host.querySelector<HTMLInputElement>('input[type="password"]')!;
    const userId = host.querySelector<HTMLInputElement>('input[inputmode="numeric"]')!;
    await act(async () => {
      type(token, "second.bot.token");
      type(userId, "104");
    });
    await act(async () => button(host, "Connect bot").click());
    expect(api.put).toHaveBeenCalledWith(path, { bot_token: "second.bot.token", discord_user_id: "104" });
    expect(token.value).toBe("");
    expect(host.textContent).toContain("Second Bot");
    expect(host.textContent).toContain("Connected");

    const channel = host.querySelector<HTMLInputElement>('input[placeholder="Leave blank for DM-only chat"]')!;
    await act(async () => type(channel, "205"));
    await act(async () => button(host, "Save channel").click());
    expect(api.patch).toHaveBeenCalledWith(path, { discord_channel_id: "205" });
    expect(channel.value).toBe("205");
    expect(token.value).toBe("");

    const mirror = [...host.querySelectorAll<HTMLLabelElement>("label.check-field")]
      .find((label) => label.textContent?.includes("Discord DM"))!.querySelector("input")!;
    expect(mirror.checked).toBe(false);
    await act(async () => mirror.click());
    expect(api.patch).toHaveBeenLastCalledWith(path, { mirror_web: true });
    expect(mirror.checked).toBe(true);

    await act(async () => button(host, "Disconnect").click());
    const dialog = document.querySelector('[role="dialog"]')!;
    await act(async () => button(dialog, "Disconnect").click());
    expect(api.del).toHaveBeenCalledWith(path);
    expect(host.textContent).not.toContain("Second Bot");
    expect(button(host, "Connect bot")).toBeDefined();
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
