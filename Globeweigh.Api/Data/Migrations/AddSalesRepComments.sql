-- Rep comments: a note from the sales rep to the office about the order ("ring before
-- delivery is booked"). Typed on the order in the mobile app (and My Orders), kept on the
-- sales order and copied onto the open order it becomes, where the order details show it.
-- Never printed and never shown to the pickers: those are Comments and PickingComments.
-- Named to run after AddSalesOrderTables.sql (alphabetical). Idempotent.
SET QUOTED_IDENTIFIER ON;
GO
IF COL_LENGTH('dbo.DispatchOrder', 'RepComments') IS NULL
    ALTER TABLE dbo.DispatchOrder ADD RepComments NVARCHAR(MAX) NULL;
GO
IF OBJECT_ID('dbo.SalesOrder', 'U') IS NOT NULL AND COL_LENGTH('dbo.SalesOrder', 'RepComments') IS NULL
    ALTER TABLE dbo.SalesOrder ADD RepComments NVARCHAR(MAX) NULL;
GO
