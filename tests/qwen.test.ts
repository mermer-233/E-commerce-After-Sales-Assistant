import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { AgentHarness } from "../src/lib/agents/harness";
import { createOrchestrator } from "../src/lib/agents/orchestrator";
vi.mock("../src/lib/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/store")>()),
  caseView: vi.fn(async () => ({
    id: "test-case",
    scenario: "damaged",
    order: { number: "PP-1001", customer: "Alex Morgan", purchased: 2 },
    stock: 12,
    proposal: null,
    receipt: null,
  })),
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it("sends the real Agent tool schemas and reasoning to the Beijing Bailian Responses endpoint", async () => {
  vi.stubEnv("AI_PROVIDER", "dashscope");
  vi.stubEnv("AI_MODEL", "qwen3.8-max");
  vi.stubEnv("DASHSCOPE_API_KEY", "fake-test-key");
  vi.stubEnv(
    "DASHSCOPE_BASE_URL",
    "https://ws-test.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
  );
  let destination = "";
  let captured: unknown;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      destination = String(url);
      captured = JSON.parse(String(init.body));
      return Response.json({
        id: "resp_test",
        object: "response",
        created_at: 1,
        model: "qwen3.8-max",
        status: "completed",
        error: null,
        incomplete_details: null,
        output: [
          {
            type: "message",
            id: "msg_test",
            role: "assistant",
            status: "completed",
            content: [{ type: "output_text", text: "OK", annotations: [] }],
          },
        ],
        usage: {
          input_tokens: 2,
          output_tokens: 1,
          total_tokens: 3,
          input_tokens_details: { cached_tokens: 0 },
          output_tokens_details: { reasoning_tokens: 0 },
        },
      });
    }),
  );
  const result = await createOrchestrator(
    new AgentHarness("test-case", "test-owner", "test-run", []),
    "tool",
    "Say OK.",
  ).generate({ prompt: "Say OK." });
  expect(result.text).toBe("OK");
  const sent = z
    .object({
      model: z.string(),
      reasoning: z.object({ effort: z.string() }),
      store: z.boolean(),
      tools: z.array(z.object({ name: z.string() })),
    })
    .parse(captured);
  expect(destination).toBe(
    "https://ws-test.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/responses",
  );
  expect(sent.model).toBe("qwen3.8-max");
  expect(sent.reasoning.effort).toBe("medium");
  expect(sent.store).toBe(false);
  expect(sent.tools.map((t) => t.name)).toContain("callSpecialist");
  expect(sent.tools.map((t) => t.name)).not.toContain("approveReplacement");
});
