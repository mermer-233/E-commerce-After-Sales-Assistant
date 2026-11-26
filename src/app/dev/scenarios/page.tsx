"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
export default function LegacyScenarios() {
  const router = useRouter();
  const [scenario, setScenario] = useState("damaged"),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <main className="page">
      <h1>开发测试：旧单工单场景</h1>
      <p>
        仅用于兼容原回归测试。老板请从首页的“售后申请”开始。PP
        编号是演示订单号。
      </p>
      <label>
        测试场景{" "}
        <select
          aria-label="演示场景"
          value={scenario}
          onChange={(e) => setScenario(e.target.value)}
        >
          <option value="damaged">破损补发</option>
          <option value="missing">信息待补充</option>
          <option value="expired">超过售后期限</option>
          <option value="stock">补发库存不足</option>
          <option value="premium">高金额补发 · 主管审核</option>
        </select>
      </label>
      <button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const r = await fetch("/api/cases", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ scenario }),
            });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error);
            router.push("/");
            router.refresh();
          } catch (e) {
            setMessage(e instanceof Error ? e.message : "创建失败");
          } finally {
            setBusy(false);
          }
        }}
      >
        新建工单
      </button>
      <p role="status">{message}</p>
      <Link href="/">返回售后申请</Link>
    </main>
  );
}
