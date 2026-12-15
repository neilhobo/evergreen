-- Stock take report (Stock > Stock Takes: select a made-current take to see what the
-- system held against what was counted).
--   StockTakeItem.SystemCount  pallets the take's location held of the product at the
--                              moment the take was made current (NULL = made current before
--                              this release: the report rebuilds the figure from the
--                              earlier takes, transfers and pallet dates instead).
--   StockTakeItem.NotCounted   1 = a 0 line added by "Zero all other products", i.e. the
--                              product was not counted, as opposed to counted and found 0.
--   StockTake.MarkedOut / BroughtBack / PalletsCreated
--                              what making the take current did to the pallet list.
-- Idempotent; run once against GbEvergreen.
IF COL_LENGTH('dbo.StockTakeItem', 'SystemCount') IS NULL
    ALTER TABLE dbo.StockTakeItem ADD SystemCount int NULL;
IF COL_LENGTH('dbo.StockTakeItem', 'NotCounted') IS NULL
    ALTER TABLE dbo.StockTakeItem ADD NotCounted bit NOT NULL CONSTRAINT DF_StockTakeItem_NotCounted DEFAULT (0);
IF COL_LENGTH('dbo.StockTake', 'MarkedOut') IS NULL
    ALTER TABLE dbo.StockTake ADD MarkedOut int NULL, BroughtBack int NULL, PalletsCreated int NULL;
GO
-- A 0 line dated after its take was made current can only be a zero line added
-- afterwards on the client's behalf (takes 137 and 139, 8 Dec 2026): not counted.
UPDATE i SET NotCounted = 1
FROM dbo.StockTakeItem i
JOIN dbo.StockTake t ON t.id = i.StockTakeId
WHERE i.PalletCount = 0 AND i.NotCounted = 0
  AND t.DateMadeCurrentStock IS NOT NULL AND i.DateCreated > t.DateMadeCurrentStock;
GO
