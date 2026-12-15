// A delivery label for a grid cell (fmtDelivery / dayLabel output). A week-commencing one
// ("W/C 30/11/2026") is drawn as the date with a "W/C" badge to its right (.delivery-wc,
// App.css), so the dates still line up down the column and a week stands out from a day.
export default function DeliveryText({ text }: { text: string }) {
  if (!text.startsWith("W/C ")) return <>{text}</>;
  return (
    <>
      {text.slice(4)}
      <span className="delivery-wc" title="Week commencing">
        W/C
      </span>
    </>
  );
}
