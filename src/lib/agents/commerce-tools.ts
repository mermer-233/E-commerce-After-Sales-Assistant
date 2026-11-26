import { tool } from "ai";
import { z } from "zod";
import { getCase, caseView } from "../store";
import { POLICY } from "../fixtures";
import { db } from "../db";

import { catalogue } from "../catalogue";
export { catalogue } from "../catalogue";

export function commerceTools(caseId: string, owner: string) {
  const products = async () => {
    const c = await getCase(caseId, owner);
    const shared = c.shop_order_id
      ? (
          await db().query(
            "SELECT sku,available FROM shop_inventory WHERE owner=$1",
            [owner],
          )
        ).rows
      : null;
    return catalogue.map((p) =>
      p.sku === c.order_data.sku
        ? { ...p, priceCents: c.order_data.unitPriceCents, stock: c.stock }
        : {
            ...p,
            stock: shared
              ? (shared.find((i) => i.sku === p.sku)?.available ?? 0)
              : p.stock,
          },
    );
  };
  return {
    searchAlternatives: tool({
      description:
        "按预算和材质搜索当前杯具订单的替代商品。仅建议，不代表可以换货或已获同意。",
      inputSchema: z.object({
        maxPriceCents: z.number().int().min(0).max(1000000).optional(),
        material: z.enum(["陶瓷", "不锈钢", "玻璃"]).optional(),
      }),
      execute: async ({ maxPriceCents, material }) => {
        const c = await getCase(caseId, owner);
        return {
          simulated: true,
          referenceDate: c.shop_order_id
            ? new Date().toISOString().slice(0, 10)
            : POLICY.referenceDate,
          items: (await products()).filter(
            (p) =>
              p.sku !== c.order_data.sku &&
              p.stock > 0 &&
              (maxPriceCents === undefined || p.priceCents <= maxPriceCents) &&
              (!material || p.material === material),
          ),
          limitation:
            "仅提供备选清单。选定后由订单专家提交换款待审方案；差价由老板承担或人工登记顾客付款。不能执行真实支付或退款。",
        };
      },
    }),
    compareProducts: tool({
      description:
        "比较目录内 2 至 3 个 SKU 的材质、容量、库存及与原订单单价的差额。差额不是优惠或退款金额。",
      inputSchema: z.object({
        skus: z
          .array(z.enum(["MUG-SAGE", "MUG-CREAM", "MUG-STEEL", "MUG-GLASS"]))
          .min(2)
          .max(3),
      }),
      execute: async ({ skus }) => {
        const c = await getCase(caseId, owner);
        return {
          simulated: true,
          items: (await products())
            .filter((p) => skus.includes(p.sku))
            .map((p) => ({
              ...p,
              differenceCents: p.priceCents - c.order_data.unitPriceCents,
            })),
          executable: false,
          nextAction:
            "此工具仅比较。用户选定商品及差价承担方后，由订单专家 proposeExchange 保存待审方案，老板确认后才执行本地换款补发。",
        };
      },
    }),
    planFulfillment: tool({
      description:
        "读取原 SKU 的两仓可用量，按请求数量评估补发可行性与模拟配送选项；不预留库存、不发货。",
      inputSchema: z.object({ quantity: z.number().int().min(1).max(10) }),
      execute: async ({ quantity }) => {
        const c = await getCase(caseId, owner);
        const east = Math.ceil(c.stock * 0.6);
        return {
          simulated: true,
          sku: c.order_data.sku,
          quantity,
          available: c.stock,
          feasible: c.stock >= quantity,
          warehouses: c.shop_order_id
            ? []
            : [
                { name: "华东演示仓", available: east },
                { name: "华南演示仓", available: c.stock - east },
              ],
          options:
            c.stock >= quantity
              ? [
                  {
                    carrier: "标准配送（模拟）",
                    daysAfterDispatch: "3–5",
                    costCents: 0,
                  },
                  {
                    carrier: "加急配送（模拟）",
                    daysAfterDispatch: "1–2",
                    costCents: 1800,
                  },
                ]
              : [],
          limitation:
            "配送选项是模拟估计，不是到货承诺；店铺库存为共享可用量，店铺模式尚无分仓数据。库存以最终审批事务为准，无支付运费功能。",
        };
      },
    }),
    getRestockSchedule: tool({
      description: "查询演示补货计划。计划不是可用库存，不能据此绕过缺货限制。",
      inputSchema: z.object({}),
      execute: async () => {
        const c = await getCase(caseId, owner);
        return {
          simulated: true,
          referenceDate: c.shop_order_id
            ? new Date().toISOString().slice(0, 10)
            : POLICY.referenceDate,
          sku: c.order_data.sku,
          available: c.stock,
          planned:
            !c.shop_order_id && c.stock === 0
              ? [
                  {
                    warehouse: "华东演示仓",
                    date: "2026-09-20",
                    quantity: 6,
                    confirmed: false,
                  },
                ]
              : [],
          limitation: c.shop_order_id
            ? "店铺尚未录入供应商补货计划，不能推测到货时间，请老板核实。"
            : "固定演示日期，非实时补货承诺；当前不可创建缺货预订。",
        };
      },
    }),
    getFulfillmentStatus: tool({
      description: "查询已保存模拟补发凭证，区分批准和实际发货。",
      inputSchema: z.object({}),
      execute: async () => {
        const v = await caseView(caseId, owner);
        return {
          simulated: true,
          historicalService: v.order.serviceHistory ?? null,
          proposalStatus: v.proposal?.status ?? null,
          receiptId: v.receipt?.id ?? null,
          shipmentStatus: v.aftersales?.state ?? "未接入真实物流",
          trackingNumber: v.aftersales?.tracking ?? null,
          carrier: v.aftersales?.carrier ?? null,
          source: "老板手工登记，未经物流接口核验",
        };
      },
    }),
  };
}
