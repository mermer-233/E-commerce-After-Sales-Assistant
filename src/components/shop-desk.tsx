"use client";
import { useCallback, useEffect, useState } from "react";
import { RequestSummary } from "./request-summary";
import { sampleRequest } from "@/lib/shop-samples";
type Order = {
  id: string;
  number: string;
  source: string;
  available: number;
  replaced: number;
  order_data: {
    number: string;
    customer: string;
    item: string;
    sku: string;
    purchased: number;
    unitPriceCents: number;
    delivered: string;
  };
};
type RequestRow = {
  id: string;
  order_id: string;
  case_id: string | null;
  number: string;
  order_data: Order["order_data"];
  quantity: number | null;
  description: string;
  progress: string;
  exchange?: { name: string; differenceCents: number; payer: string } | null;
  state: string;
  carrier: string | null;
  tracking: string | null;
  history: { kind: string; note: string; created_at: string }[];
};
const labels: Record<string, string> = {
  pending: "待处理",
  processing: "处理中",
  waiting_customer: "待顾客回复",
  review: "待老板确认",
  awaiting_info: "待补充材料",
  ready_to_ship: "待发货",
  shipped: "已发货 · 待确认收货",
  resolved: "已解决",
  closed: "已关闭",
  declined: "方案已拒绝 · 待沟通",
};
async function call(body?: unknown) {
  const r = await fetch(
    "/api/shop",
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const d = await r.json();
  if (!r.ok) throw new Error(d.error);
  return d;
}
export function ShopDesk({
  onOpen,
  initialRequestId = "",
}: {
  initialRequestId?: string;
  onOpen: (id: string, review?: boolean) => Promise<void>;
}) {
  const [data, setData] = useState<{ orders: Order[]; requests: RequestRow[] }>(
    { orders: [], requests: [] },
  );
  const [error, setError] = useState(""),
    [detailError, setDetailError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [orderId, setOrderId] = useState(""),
    [selected, setSelected] = useState(initialRequestId),
    [filter, setFilter] = useState("all"),
    [showForm, setShowForm] = useState(false),
    [note, setNote] = useState(""),
    [carrier, setCarrier] = useState(""),
    [tracking, setTracking] = useState("");
  const [confirmedQuantity, setConfirmedQuantity] = useState("");
  const refresh = useCallback(async () => setData(await call()), []);
  useEffect(() => {
    void Promise.resolve()
      .then(refresh)
      .catch((e) => setError(e.message));
    const t = setInterval(() => void refresh().catch(() => {}), 3000);
    return () => clearInterval(t);
  }, [refresh]);
  async function act(body: unknown, open = false) {
    const isProgress =
      typeof body === "object" && body !== null && "note" in body;
    setDetailError("");
    setNotice("");
    if (isProgress && !String(body.note ?? "").trim()) {
      setDetailError(
        "请先填写操作说明，例如：已安排补发 1 件，以下为演示运单。",
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const r = await call(body);
      await refresh();
      if (r.id) setSelected(r.id);
      setConfirmedQuantity("");
      if (open) await onOpen(r.caseId);
      if (r.state)
        setNotice(
          `操作成功，申请状态已更新为“${labels[r.state] ?? r.state}”。`,
        );
      return r;
    } catch (e) {
      (isProgress ? setDetailError : setError)(
        e instanceof Error ? e.message : "操作失败",
      );
    } finally {
      setBusy(false);
    }
  }
  const current = data.requests.find((r) => r.id === selected);
  const chosen = data.orders.find((o) => o.id === orderId);
  const sample = chosen ? sampleRequest(chosen.order_data) : null;
  const list = data.requests.filter(
    (r) =>
      filter === "all" ||
      (filter === "active"
        ? !["resolved", "closed"].includes(r.progress)
        : r.progress === filter),
  );
  return (
    <section className="shop-desk">
      <div className="shop-intro">
        <div>
          <h2>售后申请</h2>
          <p>收到申请，核查处理，跟进结果，标记已解决。</p>
          <small>
            本地模拟店铺 · 单订单单款商品 ·
            未连接淘宝或真实物流；数据保存在当前浏览器会话所属店铺。
          </small>
        </div>
        {!data.orders.length && (
          <button
            className="primary"
            disabled={busy}
            onClick={() => void act({ action: "seed" })}
          >
            加载店铺示例数据
          </button>
        )}
      </div>
      {data.orders.length > 0 && (
        <button
          className="primary"
          onClick={async () => {
            await act({ action: "seed" });
            setShowForm(!showForm);
            if (!orderId) setOrderId(data.orders[0].id);
          }}
        >
          模拟收到售后申请
        </button>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {showForm && chosen && sample && (
        <form
          className="panel padded shop-form"
          onSubmit={(e) => {
            e.preventDefault();
            void act({
              action: "receive-sample",
              orderId,
            }).then((r) => {
              if (r) {
                setShowForm(false);
              }
            });
          }}
        >
          <h3>待接收的模拟申请</h3>
          <label>
            选择顾客遇到的问题
            <select
              aria-label="关联订单"
              value={orderId}
              onChange={(e) => {
                setOrderId(e.target.value);
              }}
            >
              {data.orders.map((o) => (
                <option key={o.id} value={o.id}>
                  {sampleRequest(o.order_data)?.issue ?? "售后申请"} ·{" "}
                  {o.number} · {o.order_data.customer}
                </option>
              ))}
            </select>
          </label>
          <small>
            购买 {chosen.order_data.purchased} 件 · 已补发 {chosen.replaced} 件
            · 签收 {chosen.order_data.delivered} · 共享库存 {chosen.available}{" "}
            件
          </small>
          <article className="review-material" aria-label="整理好的顾客诉求">
            <h3>顾客诉求 · 已整理</h3>
            <p>
              <strong>商品：</strong>
              {chosen.order_data.item}
            </p>
            <p>
              <strong>问题：</strong>
              {sample.issue}
            </p>
            <p>
              <strong>涉及数量：</strong>
              {sample.quantity === null
                ? "待顾客补充"
                : `${sample.quantity} 件`}
            </p>
            <p>
              <strong>期望处理：</strong>
              {sample.request}
            </p>
            <p>
              <strong>顾客原话：</strong>“{sample.original}”
            </p>
            <small>
              预设模拟顾客信息，尚未核验破损材料；是否符合售后政策由后续核查确定。
            </small>
          </article>
          <p className="sample-coverage">
            <strong>本案例可体验：</strong>
            {sample.capability}
          </p>
          <button className="primary" disabled={busy}>
            接收这份申请
          </button>
        </form>
      )}
      <div className="actions shop-filters">
        <select
          aria-label="申请状态筛选"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="active">未结束的申请</option>
          <option value="all">全部申请</option>
          <option value="pending">待处理</option>
          <option value="resolved">已解决</option>
          <option value="closed">已关闭</option>
        </select>
        <small>处理结果自动从关联方案读取；发货与收货由老板手工确认。</small>
      </div>
      <div className="panel table-wrap">
        <table>
          <thead>
            <tr>
              <th>订单 / 顾客</th>
              <th>售后诉求</th>
              <th>进度</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id}>
                <td>
                  {r.number}
                  <small>
                    {r.order_data.customer} · {r.order_data.item}
                  </small>
                </td>
                <td>
                  <RequestSummary
                    description={r.description}
                    item={r.order_data.item}
                    quantity={r.quantity}
                  />
                </td>
                <td>
                  <span className="badge">{labels[r.progress]}</span>
                  <small>
                    {r.carrier} {r.tracking}
                  </small>
                </td>
                <td>
                  <div className="actions">
                    <button
                      disabled={
                        busy ||
                        (!r.case_id && ["resolved", "closed"].includes(r.state))
                      }
                      onClick={() =>
                        void act({ action: "open", id: r.id }, true)
                      }
                    >
                      {r.case_id ? "打开工单" : "开始处理"}
                    </button>
                    <button
                      onClick={() => {
                        setSelected(r.id);
                        setConfirmedQuantity("");
                        setDetailError("");
                        setNotice("");
                        setNote("");
                        setCarrier("");
                        setTracking("");
                      }}
                    >
                      进度详情
                    </button>
                    {r.progress === "review" && r.case_id && (
                      <button onClick={() => void onOpen(r.case_id!, true)}>
                        老板确认
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!list.length && (
          <p className="empty">
            暂无申请。点击上方“模拟收到售后申请”，选择并接收已整理好的顾客诉求。
          </p>
        )}
      </div>
      {current && (
        <section className="panel padded shop-form">
          <h3>
            {current.number} · {labels[current.progress]}
          </h3>
          <RequestSummary
            description={current.description}
            item={current.order_data.item}
            quantity={current.quantity}
          />
          <ol>
            {current.history.map((e, i) => (
              <li key={i}>
                {e.note}
                <small>{new Date(e.created_at).toLocaleString("zh-CN")}</small>
              </li>
            ))}
          </ol>
          <small>
            {current.exchange && (
              <span>
                换款商品：{current.exchange.name}；差价 ¥
                {(current.exchange.differenceCents / 100).toFixed(2)}，
                {current.exchange.payer === "merchant"
                  ? "老板承担"
                  : "顾客承担，须老板核实收款"}
                。<br />
              </span>
            )}
            以下操作需先在“老板确认”中以主管口令解锁老板身份。运单和收货状态均为手工登记，不代表物流平台核验。
          </small>
          {!["resolved", "closed"].includes(current.state) && (
            <>
              <label>
                操作说明 / 顾客补充回复（必填）
                <textarea
                  aria-label="操作说明"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={1000}
                  placeholder="记录沟通结果、发货说明或顾客确认收货情况"
                />
              </label>
              {current.progress === "ready_to_ship" && (
                <div className="actions">
                  <label>
                    快递公司（必填）
                    <input
                      aria-label="快递公司"
                      placeholder="快递公司"
                      value={carrier}
                      maxLength={80}
                      onChange={(e) => setCarrier(e.target.value)}
                    />
                  </label>
                  <label>
                    运单号（必填，不是日期）
                    <input
                      aria-label="运单号"
                      placeholder="演示可填 DEMO-LOCAL1001"
                      value={tracking}
                      maxLength={80}
                      onChange={(e) => setTracking(e.target.value)}
                    />
                  </label>
                </div>
              )}
              {current.state === "waiting_customer" &&
                current.quantity === null && (
                  <label>
                    顾客确认的涉及数量
                    <input
                      aria-label="顾客确认的涉及数量"
                      type="number"
                      min="1"
                      max={current.order_data.purchased}
                      value={confirmedQuantity}
                      onChange={(e) => setConfirmedQuantity(e.target.value)}
                    />
                  </label>
                )}
              <div className="actions">
                {(current.progress === "processing" ||
                  current.progress === "declined") && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void act({ action: "wait", id: current.id, note })
                    }
                  >
                    等待顾客回复
                  </button>
                )}
                {current.state === "waiting_customer" && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void act({
                        action: "resume",
                        id: current.id,
                        note,
                        ...(current.quantity === null
                          ? { confirmedQuantity: Number(confirmedQuantity) }
                          : {}),
                      })
                    }
                  >
                    保存回复并恢复处理
                  </button>
                )}
                {current.progress === "ready_to_ship" && (
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() =>
                      void act({
                        action: "ship",
                        id: current.id,
                        note,
                        carrier,
                        tracking,
                      })
                    }
                  >
                    登记已发货
                  </button>
                )}
                {[
                  "shipped",
                  "processing",
                  "declined",
                  "waiting_customer",
                ].includes(current.progress) && (
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() =>
                      void act({ action: "resolve", id: current.id, note })
                    }
                  >
                    标记已解决
                  </button>
                )}
                {[
                  "pending",
                  "processing",
                  "declined",
                  "waiting_customer",
                ].includes(current.progress) && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void act({ action: "close", id: current.id, note })
                    }
                  >
                    无需补发，关闭申请
                  </button>
                )}
              </div>
            </>
          )}
          {detailError && (
            <p role="alert" className="error">
              {detailError}
            </p>
          )}
          {notice && (
            <p role="status" className="success">
              {notice}
            </p>
          )}
        </section>
      )}
    </section>
  );
}
