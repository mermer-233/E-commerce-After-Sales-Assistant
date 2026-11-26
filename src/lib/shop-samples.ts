// Prepared fictional customer requests, shared by preview and server ingestion.
export function sampleRequest(order: { number: string; item: string }) {
  const examples: Record<
    string,
    {
      issue: string;
      request: string;
      original: string;
      quantity?: number | null;
      kind?: string;
      capability?: string;
    }
  > = {
    "LOCAL-1001": {
      issue: "杯口破损",
      request: "补发同款 1 件",
      original:
        "收到两个杯子，其中一个杯口破损了，另一个完好。麻烦补发一个同款，谢谢。",
    },
    "LOCAL-1002": {
      issue: "杯身有裂纹",
      request: "核查后补发同款 1 件",
      original:
        "奶油白杯子有一个杯身有裂纹，装水会渗漏。希望帮我换成完好的同款。",
    },
    "LOCAL-1003": {
      issue: "杯把连接处损坏",
      request: "补发同款 1 件",
      original:
        "不锈钢杯有一个杯把连接处损坏，拿起来不稳，另一个没问题。请帮我补发一个。",
    },
    "LOCAL-1004": {
      issue: "玻璃杯破碎",
      request: "优先补发；缺货时了解补货时间或替代款",
      original:
        "一个玻璃杯收到时已经碎了，希望补发同款。如果暂时没货，请告诉我什么时候补货，或有什么替代款可以选择，我确认后再处理。",
    },
    "LOCAL-1005": {
      issue: "较晚反馈的杯身裂纹",
      request: "核查是否仍可补发",
      original:
        "之前买的两个杯子一直没拆开，今天发现其中一个杯身有裂纹。签收已经有一段时间了，想问还能不能补发一个？",
    },
    "LOCAL-1006": {
      issue: "问题与数量未说明",
      request: "先确认具体问题和数量",
      original: "收到的杯子有点问题，帮我处理一下。",
      quantity: null,
      capability: "识别信息缺失 → 询问顾客 → 补充后继续核查",
    },
    "LOCAL-1007": {
      issue: "玻璃杯破碎，咨询补货",
      request: "查询同款库存及补货计划",
      original:
        "一个玻璃杯碎了，我还是想要同款。如果没货，能帮我查下什么时候补货吗？",
      capability: "库存查询 → 补货计划查询；没有计划时明确告知未知",
    },
    "LOCAL-1008": {
      issue: "缺货时比较替代商品",
      request: "比较 100 元以内有货的陶瓷替代杯",
      original:
        "一个玻璃杯碎了。如果同款缺货，请帮我比较一下100元以内有货的陶瓷杯，说明容量和价格差别，我选好后再决定。",
      capability:
        "库存专家与商品专家会商 → 按预算材质搜索 → 商品比较；只建议不换货",
    },
    "LOCAL-1009": {
      issue: "询问此前补发进度",
      request: "查询补发状态并准备回复",
      original: "之前说给我补发一个杯子，请问已经发出了吗？能给我运单号吗？",
      kind: "status",
      capability: "读取已有模拟历史发货记录 → 回复顾客，不创建新补发",
    },
    "LOCAL-1010": {
      issue: "已补足数量后再次申请",
      request: "核查历史售后，避免重复补发",
      original:
        "之前这个订单给我补发过两个杯子了，我想再申请补发一个，麻烦帮我看一下。",
      kind: "duplicate",
      capability: "历史补发核查 → 数量限制拦截 → 解释处理结果",
    },
    "LOCAL-1011": {
      issue: "杯具使用咨询，无破损",
      request: "解释商品材质和容量，无需补发",
      original:
        "杯子没有破损。我想确认这个杯子的材质和容量，说明清楚就可以，不需要补发。",
      kind: "consultation",
      capability: "商品规格核查 → 回复草稿 → 记录结果并标记解决",
    },
  };
  const example = examples[order.number];
  if (!example) return null;
  const quantity = example.quantity === undefined ? 1 : example.quantity;
  return {
    ...example,
    quantity,
    kind: example.kind ?? "replacement",
    capability:
      example.capability ??
      (order.number === "LOCAL-1005"
        ? "核查签收日期 → 超期政策判断，不擅自补发"
        : order.number === "LOCAL-1004"
          ? "缺货核查 → 补货与替代方案咨询"
          : "订单与政策核查 → 库存核查 → 保存方案 → 老板确认"),
    description: `商品：${order.item}；问题：${example.issue}；涉及数量：${quantity === null ? "待顾客补充" : quantity + " 件"}；期望处理：${example.request}。顾客原话：“${example.original}”`,
  };
}
