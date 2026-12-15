-- "Week commencing" deliveries. An order's delivery was either ASAP (DeliveryDate NULL) or a
-- day; the office also takes orders for "some time that week". DeliveryIsWeek = 1 means
-- DeliveryDate is the Monday of the week the order is wanted in, not a day. Everything that
-- sorts or buckets by DeliveryDate (Open Orders, Production Planning) keeps working off the
-- Monday; the screens and emails that print it say "W/C" instead.
--
-- On dbo.DispatchOrder and dbo.SalesOrder (a rep's draft carries it to the order it becomes),
-- and added to vwDispatchOrder, which is otherwise unchanged from OrderItemQuantityDecimal.sql.
-- Run once against GbEvergreen, BEFORE the API that reads the view column. Idempotent.
SET QUOTED_IDENTIFIER ON;
GO
IF COL_LENGTH('dbo.DispatchOrder', 'DeliveryIsWeek') IS NULL
    ALTER TABLE dbo.DispatchOrder ADD DeliveryIsWeek bit NOT NULL
        CONSTRAINT DF_DispatchOrder_DeliveryIsWeek DEFAULT (0);
GO
IF OBJECT_ID('dbo.SalesOrder', 'U') IS NOT NULL AND COL_LENGTH('dbo.SalesOrder', 'DeliveryIsWeek') IS NULL
    ALTER TABLE dbo.SalesOrder ADD DeliveryIsWeek bit NOT NULL
        CONSTRAINT DF_SalesOrder_DeliveryIsWeek DEFAULT (0);
GO
ALTER VIEW dbo.vwDispatchOrder
AS
SELECT dbo.DispatchOrder.id, dbo.DispatchOrder.OrderNo, dbo.DispatchOrder.CustomerId, dbo.DispatchOrder.DeliveryDate, dbo.DispatchOrder.Comments, dbo.DispatchOrder.DateCreated, dbo.DispatchOrder.DateDispatched,
                  dbo.DispatchOrder.DateDeleted, CASE WHEN dbo.DispatchOrder.OrderTypeId = 1 THEN 'EVR' ELSE dbo.CustomerSuppliers.Code + RIGHT('000' + CAST(dbo.DispatchOrder.OrderNo AS VARCHAR(4)), 4) END AS CustomerRef,
                  CASE WHEN dbo.DispatchOrder.OrderTypeId = 1 THEN 'EVERGREEN' ELSE dbo.CustomerSuppliers.Name END AS CustomerName,
                  CASE WHEN dbo.DispatchOrder.OrderTypeId = 1 THEN dbo.StockLocation.LocationName ELSE dbo.DispatchOrder.AddressFull END AS AddressFull, CASE WHEN dbo.DispatchOrder.DateDispatched IS NULL
                  THEN 'Open' ELSE 'Dispatched' END AS OrderStatus, dbo.DispatchOrder.VehicleReg, dbo.CustomerSuppliers.Code, dbo.GlobeweighUser.FirstName + ' ' + dbo.GlobeweighUser.Surname AS CreatedBy,
                  dbo.DispatchOrder.DatePickingComplete, dbo.Haulier.Name AS HaulierName, dbo.DispatchOrder.PoNumber, dbo.DispatchOrder.TrailerNo, ISNULL(SUM(dbo.DispatchOrder_Picked.Quantity), 0) AS PickedQuantity,
                  ISNULL(SUM(dbo.DispatchOrder_Picked.Weight), 0) AS PickedWeight, dbo.DispatchOrder.OrderTypeId, dbo.DispatchOrder.TransferOrderNo, dbo.DispatchOrder.HaulierId, CAST(ISNULL
                      ((SELECT CEILING(SUM(Quantity)) AS Expr1
                        FROM      dbo.DispatchOrderItem
                        WHERE   (OrderId = dbo.DispatchOrder.id)), 0) AS int) AS TotalQuantityOrdered, dbo.DispatchOrder.WeighbridgeRecordId, CAST(ISNULL(CASE WHEN dbo.DispatchOrder.WeighbridgeRecordId > 0 THEN 1 ELSE 0 END, 0) AS bit) AS Assigned,
                  dbo.DispatchOrder.SortOrder, CHAR(64 + dbo.DispatchOrder.SortOrder) AS SortOrderLetter, dbo.DispatchOrder.DeliveryIsWeek
FROM     dbo.DispatchOrder LEFT OUTER JOIN
                  dbo.CustomerSuppliers ON dbo.DispatchOrder.CustomerId = dbo.CustomerSuppliers.id LEFT OUTER JOIN
                  dbo.Haulier ON dbo.DispatchOrder.HaulierId = dbo.Haulier.id LEFT OUTER JOIN
                  dbo.GlobeweighUser ON dbo.DispatchOrder.CreatedById = dbo.GlobeweighUser.id LEFT OUTER JOIN
                  dbo.DispatchOrder_Picked ON dbo.DispatchOrder.id = dbo.DispatchOrder_Picked.DispatchOrderId
                      AND dbo.DispatchOrder_Picked.DateDeleted IS NULL LEFT OUTER JOIN
                  dbo.StockLocation ON dbo.DispatchOrder.TransferLocationId = dbo.StockLocation.id
WHERE  (dbo.DispatchOrder.DateDeleted IS NULL)
GROUP BY dbo.DispatchOrder.id, dbo.DispatchOrder.OrderNo, dbo.DispatchOrder.CustomerId, dbo.DispatchOrder.DeliveryDate, dbo.DispatchOrder.Comments, dbo.DispatchOrder.DateCreated, dbo.DispatchOrder.DateDispatched,
                  dbo.DispatchOrder.DateDeleted, dbo.CustomerSuppliers.Name, dbo.DispatchOrder.AddressFull, dbo.DispatchOrder.VehicleReg, dbo.CustomerSuppliers.Code, dbo.GlobeweighUser.FirstName, dbo.GlobeweighUser.Surname,
                  dbo.DispatchOrder.DatePickingComplete, dbo.Haulier.Name, dbo.DispatchOrder.PoNumber, dbo.DispatchOrder.TrailerNo, dbo.DispatchOrder.OrderTypeId, dbo.DispatchOrder.TransferOrderNo, dbo.StockLocation.LocationName,
                  dbo.DispatchOrder.HaulierId, dbo.DispatchOrder.WeighbridgeRecordId, dbo.DispatchOrder.SortOrder, dbo.DispatchOrder.DeliveryIsWeek
GO
