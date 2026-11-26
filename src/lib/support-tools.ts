import { tool } from "ai";
import { z } from "zod";
import { POLICY } from "./fixtures";
import { addEvent, caseView, DomainError, getCase, propose } from "./store";

// Scoped business tools for specialist agents; instrumentation belongs to AgentHarness.
// No shell, SQL, approval credential, or fulfillment tool is exposed to the model.
export function createSupportTools(
  caseId: string,
  owner: string,
  runToken: string,
) {
  const scopedTools = {
    proposeExchange: tool({
      description:
        "按用户已选定的替代 SKU 和差价承担方保存换款待审方案。价格和差价由服务端计算。只生成建议，不审批、不收款。顾客同意和收款由老板在确认页面核实。等待顾客回复时允许先拟方案。",
      inputSchema: z.object({
        sku: z.string().max(40),
        quantity: z.number().int().min(1).max(10),
        payer: z.enum(["merchant", "customer"]),
        reason: z.string().min(1).max(500),
      }),
      execute: async ({ sku, quantity, payer, reason }) => {
        try {
          const proposal = await propose(
            caseId,
            owner,
            quantity,
            reason,
            runToken,
            { sku, payer },
          );
          return {
            ok: true,
            proposal,
            instruction:
              "已保存换款待审方案，请老板到老板确认页核对顾客同意和差价收款；本操作未批准、未收款、未发货。",
          };
        } catch (e) {
          if (!(e instanceof DomainError)) throw e;
          await addEvent(caseId, "proposal_blocked", { reason: e.message });
          return { ok: false, error: e.message };
        }
      },
    }),
    lookupOrder: tool({
      description:
        "Verify the order number supplied in the selected case context.",
      inputSchema: z.object({ orderNumber: z.string().max(30) }),
      execute: async ({ orderNumber }) => {
        const record = await getCase(caseId, owner);
        if (orderNumber !== record.order_data.number)
          return {
            ok: false,
            error:
              "Order not found in this case. Ask the customer to check their order number.",
          };
        await addEvent(caseId, "order_checked", { order: orderNumber });
        return {
          ok: true,
          order: record.order_data,
          historicalReplaced: (await caseView(caseId, owner))
            .historicalReplaced,
          referenceDate: (await caseView(caseId, owner)).policy.referenceDate,
        };
      },
    }),
    readPolicy: tool({
      description:
        "Read the fictional store damage replacement policy before proposing a resolution.",
      inputSchema: z.object({}),
      execute: async () => {
        await addEvent(caseId, "policy_checked", { version: POLICY.version });
        return (await caseView(caseId, owner)).policy;
      },
    }),
    checkStock: tool({
      description: "Check replacement stock for the item in this case.",
      inputSchema: z.object({}),
      execute: async () => {
        const record = await getCase(caseId, owner);
        await addEvent(caseId, "stock_checked", { available: record.stock });
        return { sku: record.order_data.sku, available: record.stock };
      },
    }),
    proposeReplacement: tool({
      description:
        "Save a pending replacement proposal after checking order, policy, stock and damaged quantity. This does not approve or fulfill it.",
      inputSchema: z.object({
        quantity: z.number().int().min(1).max(10),
        damageDescription: z.string().min(1).max(500),
      }),
      execute: async ({ quantity, damageDescription }) => {
        try {
          const proposal = await propose(
            caseId,
            owner,
            quantity,
            damageDescription,
            runToken,
          );
          return {
            ok: true,
            proposal: {
              id: proposal.id,
              quantity: proposal.quantity,
              status: proposal.status,
            },
            instruction:
              "Report the saved status. A pending proposal requires a human reviewer. Only a stored receipt proves fulfillment.",
          };
        } catch (error) {
          if (!(error instanceof DomainError)) throw error;
          await addEvent(caseId, "proposal_blocked", { reason: error.message });
          return { ok: false, error: error.message };
        }
      },
    }),
    checkResolution: tool({
      description:
        "Read authoritative proposal and receipt status, particularly after a human review. An approved receipt is simulated fulfillment only.",
      inputSchema: z.object({}),
      execute: async () => {
        const current = await caseView(caseId, owner);
        return {
          aftersales: current.aftersales,
          historicalService: current.order.serviceHistory ?? null,
          proposal: current.proposal
            ? {
                id: current.proposal.id,
                exchange: current.proposal.exchange,
                quantity: current.proposal.quantity,
                status: current.proposal.status,
                reviewState: current.proposal.review_state,
                assignedRole: current.proposal.assigned_role,
                question: current.proposal.info_question,
                answer: current.proposal.info_answer,
              }
            : null,
          receipt: current.receipt
            ? {
                id: current.receipt.id,
                quantity: current.receipt.quantity,
                fulfilledSku: current.receipt.fulfilled_sku,
                settlement: current.receipt.settlement,
              }
            : null,
        };
      },
    }),
  };
  return scopedTools;
}
