export function RequestSummary({
  description,
  item,
  quantity,
}: {
  description: string;
  item: string;
  quantity: number | null;
}) {
  // Read the persisted request, never replace historical customer text with a new fixture.
  const fields = description.match(
    /^商品：(.*?)；问题：(.*?)；涉及数量：(.*?)；期望处理：(.*?)。顾客原话：“([\s\S]*)”$/,
  );
  return (
    <div className="request-summary">
      <p>
        <strong>商品：</strong>
        {fields?.[1] ?? item}
      </p>
      {fields && (
        <p>
          <strong>问题：</strong>
          {fields[2]}
        </p>
      )}
      <p>
        <strong>涉及数量：</strong>
        {quantity === null ? "待顾客补充" : `${quantity} 件`}
      </p>
      {fields && (
        <p>
          <strong>期望处理：</strong>
          {fields[4]}
        </p>
      )}
      <p>
        <strong>顾客原话：</strong>
        {fields ? `“${fields[5]}”` : description}
      </p>
    </div>
  );
}
