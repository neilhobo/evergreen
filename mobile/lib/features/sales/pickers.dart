import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_client.dart';
import '../../data/sales_models.dart';
import 'my_orders_screen.dart' show ErrorRetry, SalesSearchField;
import 'order_screen.dart' show SalesButton;
import 'sales_format.dart';
import 'sales_providers.dart';

/// One of the rep's own customers.
/// [all]: every customer (the Sales overview), not just the rep's own.
Future<Customer?> pickCustomer(BuildContext context, {bool all = false}) => Navigator.of(
  context,
).push<Customer>(MaterialPageRoute(fullscreenDialog: true, builder: (_) => _CustomerPicker(all: all)));

class _CustomerPicker extends ConsumerStatefulWidget {
  final bool all;
  const _CustomerPicker({this.all = false});
  @override
  ConsumerState<_CustomerPicker> createState() => _CustomerPickerState();
}

class _CustomerPickerState extends ConsumerState<_CustomerPicker> {
  final _search = TextEditingController();

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final provider = widget.all ? allCustomersProvider : myCustomersProvider;
    final customers = ref.watch(provider);
    final term = _search.text.trim().toLowerCase();
    return Scaffold(
      backgroundColor: Colors.white,
      body: Column(
        children: [
          SalesHeader(
            title: 'Pick a customer',
            leading: HeaderIconButton(
              icon: Icons.close,
              tooltip: 'Close',
              onPressed: () => Navigator.of(context).pop(),
            ),
            bottom: SalesSearchField(
              controller: _search,
              hint: 'Search name or code',
              onChanged: (_) => setState(() {}),
              autofocus: true,
            ),
          ),
          Expanded(
            child: customers.when(
              loading: () => const Center(child: CircularProgressIndicator()),
              error: (e, _) => ErrorRetry(message: apiMessage(e), onRetry: () => ref.invalidate(provider)),
              data: (all) {
                final rows = all
                    .where((c) => term.isEmpty || [c.name, c.code].any((v) => v?.toLowerCase().contains(term) ?? false))
                    .toList();
                if (rows.isEmpty) {
                  return const Center(
                    child: Text('No customers match.', style: TextStyle(color: Color(0xFF556070))),
                  );
                }
                return ListView.separated(
                  itemCount: rows.length,
                  separatorBuilder: (_, _) => const Divider(height: 1, color: Color(0xFFE5E9EF)),
                  itemBuilder: (_, i) => ListTile(
                    minTileHeight: 58,
                    title: Text(rows[i].displayName, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14)),
                    subtitle: Text(
                      [rows[i].code, rows[i].costingZone].where((s) => s != null && s.isNotEmpty).join(' · '),
                      style: const TextStyle(fontSize: 12),
                    ),
                    onTap: () => Navigator.of(context).pop(rows[i]),
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

/// What [pickAddress] returns for its "Add a new address" row.
final newAddressChoice = CustomerAddress(id: -1, fields: AddressInput());

Future<CustomerAddress?> pickAddress(BuildContext context, List<CustomerAddress> addresses, int selectedId) {
  return showModalBottomSheet<CustomerAddress>(
    context: context,
    showDragHandle: true,
    backgroundColor: Colors.white,
    isScrollControlled: true,
    builder: (c) => SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.of(c).size.height * 0.7),
        child: ListView(
          shrinkWrap: true,
          children: [
            const Padding(
              padding: EdgeInsets.fromLTRB(18, 0, 18, 8),
              child: Text('Deliver to', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w600)),
            ),
            for (final a in addresses)
              ListTile(
                minTileHeight: 56,
                leading: Icon(
                  a.id == selectedId ? Icons.radio_button_checked : Icons.radio_button_off,
                  color: SalesHeader.navy,
                ),
                title: Text(
                  a.addressName ?? (a.lines.firstOrNull ?? 'Address'),
                  style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14),
                ),
                subtitle: Text(a.lines.join(', '), style: const TextStyle(fontSize: 12)),
                onTap: () => Navigator.of(c).pop(a),
              ),
            ListTile(
              minTileHeight: 56,
              leading: const Icon(Icons.add, color: SalesHeader.navy),
              title: const Text(
                'Add a new address',
                style: TextStyle(fontWeight: FontWeight.w600, fontSize: 14, color: SalesHeader.navy),
              ),
              onTap: () => Navigator.of(c).pop(newAddressChoice),
            ),
          ],
        ),
      ),
    ),
  );
}

/// The customer's own price file (costing zone). Handed to a line's sheet, it
/// lets a rep price that line from another file, as Change does in TauriAdmin.
class CustomerZone {
  final int id;
  final String? name;
  const CustomerZone(this.id, this.name);
}

/// A product and its line (quantity + price), for the order being built.
/// [changeZone] set = the line may be priced from another price file.
Future<OrderItem?> pickProduct(
  BuildContext context, {
  required Map<int, double> zonePrices,
  required Map<int, double> customerPrices,
  required Set<int> taken,
  CustomerZone? changeZone,
}) => Navigator.of(context).push<OrderItem>(
  MaterialPageRoute(
    fullscreenDialog: true,
    builder: (_) =>
        _ProductPicker(zonePrices: zonePrices, customerPrices: customerPrices, taken: taken, changeZone: changeZone),
  ),
);

class _ProductPicker extends ConsumerStatefulWidget {
  final Map<int, double> zonePrices;
  final Map<int, double> customerPrices;
  final Set<int> taken;
  final CustomerZone? changeZone;
  const _ProductPicker({required this.zonePrices, required this.customerPrices, required this.taken, this.changeZone});

  @override
  ConsumerState<_ProductPicker> createState() => _ProductPickerState();
}

class _ProductPickerState extends ConsumerState<_ProductPicker> {
  final _search = TextEditingController();

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _choose(Product p) async {
    final r = await editLine(
      context,
      product: p,
      item: OrderItem(productId: p.id, quantity: 1, price: widget.zonePrices[p.id]),
      zonePrice: widget.zonePrices[p.id],
      customerPrice: widget.customerPrices[p.id],
      changeZone: widget.changeZone,
      adding: true,
    );
    if (r?.item != null && mounted) Navigator.of(context).pop(r!.item);
  }

  @override
  Widget build(BuildContext context) {
    final products = ref.watch(productsProvider);
    final term = _search.text.trim().toLowerCase();
    return Scaffold(
      backgroundColor: Colors.white,
      body: Column(
        children: [
          SalesHeader(
            title: 'Add product',
            leading: HeaderIconButton(
              icon: Icons.close,
              tooltip: 'Close',
              onPressed: () => Navigator.of(context).pop(),
            ),
            bottom: SalesSearchField(controller: _search, hint: 'Search products', onChanged: (_) => setState(() {})),
          ),
          Expanded(
            child: products.when(
              loading: () => const Center(child: CircularProgressIndicator()),
              error: (e, _) => ErrorRetry(message: apiMessage(e), onRetry: () => ref.invalidate(productsProvider)),
              data: (all) {
                // What the customer's zone prices (or they have a price of their own for), finished
                // products first — the products a rep sells.
                final rows =
                    all.values
                        .where((p) => !p.deleted && !widget.taken.contains(p.id))
                        .where((p) => widget.zonePrices.containsKey(p.id) || widget.customerPrices.containsKey(p.id))
                        .where(
                          (p) =>
                              term.isEmpty ||
                              [p.description, p.skuCode].any((v) => v?.toLowerCase().contains(term) ?? false),
                        )
                        .toList()
                      ..sort((a, b) {
                        final ra = a.productTypeId == Product.finishedTypeId ? 0 : 1;
                        final rb = b.productTypeId == Product.finishedTypeId ? 0 : 1;
                        return ra != rb ? ra - rb : a.name.toLowerCase().compareTo(b.name.toLowerCase());
                      });
                if (rows.isEmpty) {
                  return const Center(
                    child: Text('No priced products match.', style: TextStyle(color: Color(0xFF556070))),
                  );
                }
                return ListView.separated(
                  itemCount: rows.length,
                  separatorBuilder: (_, _) => const Divider(height: 1, color: Color(0xFFE5E9EF)),
                  itemBuilder: (_, i) {
                    final p = rows[i];
                    final own = widget.customerPrices[p.id];
                    final zone = widget.zonePrices[p.id];
                    return ListTile(
                      minTileHeight: 58,
                      title: Text(p.name, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14)),
                      subtitle: Text(
                        [
                          p.sizeUpp,
                          if (zone != null) 'Zone ${gbp(zone)}',
                          if (own != null) 'Customer ${gbp(own)}',
                        ].join(' · '),
                        style: TextStyle(fontSize: 12, color: own != null ? const Color(0xFF1D4ED8) : null),
                      ),
                      trailing: const Icon(Icons.add_circle_outline, color: SalesHeader.navy),
                      onTap: () => _choose(p),
                    );
                  },
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

class LineResult {
  final OrderItem? item;
  final bool remove;
  const LineResult.item(OrderItem this.item) : remove = false;
  const LineResult.remove() : item = null, remove = true;
}

/// Quantity and price for one line: the zone price, the customer's own
/// price where they have one, or a price typed in.
Future<LineResult?> editLine(
  BuildContext context, {
  required Product product,
  required OrderItem item,
  double? zonePrice,
  double? customerPrice,
  CustomerZone? changeZone,
  bool adding = false,
}) {
  return showModalBottomSheet<LineResult>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    backgroundColor: Colors.white,
    builder: (_) => _LineSheet(
      product: product,
      item: item,
      zonePrice: zonePrice,
      customerPrice: customerPrice,
      changeZone: changeZone,
      adding: adding,
    ),
  );
}

class _LineSheet extends ConsumerStatefulWidget {
  final Product product;
  final OrderItem item;

  /// The product's price in the customer's own price file.
  final double? zonePrice;
  final double? customerPrice;
  final CustomerZone? changeZone;
  final bool adding;
  const _LineSheet({
    required this.product,
    required this.item,
    this.zonePrice,
    this.customerPrice,
    this.changeZone,
    required this.adding,
  });

  @override
  ConsumerState<_LineSheet> createState() => _LineSheetState();
}

class _LineSheetState extends ConsumerState<_LineSheet> {
  late final _qty = TextEditingController(text: qty(widget.item.quantity ?? 1));
  late final _price = TextEditingController(text: widget.item.price?.toStringAsFixed(2) ?? '');
  String? _error;

  /// The price file this line is priced from when it isn't the customer's; null = the customer's.
  late int? _zoneId = widget.item.costingZoneId;

  /// Every price file with this product's price in it: loaded where the file
  /// can be changed, or a line already on another file has to be named.
  List<ZoneChoice>? _choices;
  bool _choicesFailed = false;

  bool get _whole => widget.product.soldBy != 'CubicMeter';

  ZoneChoice? get _changed => _zoneId == null ? null : _choices?.where((c) => c.zoneId == _zoneId).firstOrNull;

  /// What the price-file chip offers: the changed file's price, else the customer's file's.
  double? get _filePrice => _zoneId == null ? widget.zonePrice : _changed?.price;

  @override
  void initState() {
    super.initState();
    if (widget.changeZone != null || _zoneId != null) _loadChoices();
  }

  Future<void> _loadChoices() async {
    setState(() => _choicesFailed = false);
    try {
      final rows = await ref.read(salesApiProvider).zoneChoices(widget.product.id);
      if (mounted) setState(() => _choices = rows);
    } catch (_) {
      if (mounted) setState(() => _choicesFailed = true);
    }
  }

  @override
  void dispose() {
    _qty.dispose();
    _price.dispose();
    super.dispose();
  }

  void _usePrice(double p) => setState(() => _price.text = p.toStringAsFixed(2));

  /// Change: price this line from another price file, for this order only.
  Future<void> _changeZone() async {
    final own = widget.changeZone;
    final choices = _choices;
    if (own == null || choices == null) return;
    final c = await showModalBottomSheet<ZoneChoice>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      backgroundColor: Colors.white,
      builder: (_) => _ZoneSheet(
        product: widget.product,
        choices: choices,
        customerZoneId: own.id,
        currentZoneId: _zoneId ?? own.id,
      ),
    );
    if (c == null || c.price == null || !mounted) return;
    setState(() {
      _zoneId = c.zoneId == own.id ? null : c.zoneId;
      _price.text = c.price!.toStringAsFixed(2);
    });
  }

  void _ok() {
    final q = double.tryParse(_qty.text.trim());
    final p = double.tryParse(_price.text.trim());
    if (q == null || q <= 0) return setState(() => _error = 'Enter a quantity.');
    if (_whole && q != q.roundToDouble()) return setState(() => _error = 'Whole pallets only.');
    if (p == null || p < 0) return setState(() => _error = 'Enter a price.');
    Navigator.of(
      context,
    ).pop(LineResult.item(OrderItem(productId: widget.product.id, quantity: q, price: p, costingZoneId: _zoneId)));
  }

  @override
  Widget build(BuildContext context) {
    final current = double.tryParse(_price.text.trim());
    return Padding(
      padding: EdgeInsets.fromLTRB(18, 0, 18, 18 + MediaQuery.of(context).viewInsets.bottom),
      child: SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(widget.product.name, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600)),
            Text(
              '${widget.product.sizeUpp} · ${_whole ? 'price per unit' : 'price per m³'}',
              style: const TextStyle(fontSize: 12, color: Color(0xFF556070)),
            ),
            const SizedBox(height: 16),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _qty,
                    autofocus: widget.adding,
                    keyboardType: TextInputType.numberWithOptions(decimal: !_whole),
                    inputFormatters: [FilteringTextInputFormatter.allow(RegExp(_whole ? r'[0-9]' : r'[0-9.]'))],
                    decoration: InputDecoration(labelText: _whole ? 'Pallets' : 'm³'),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: TextField(
                    controller: _price,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
                    onChanged: (_) => setState(() {}),
                    decoration: const InputDecoration(labelText: 'Price £'),
                  ),
                ),
              ],
            ),
            if (widget.changeZone != null || _zoneId != null) ...[
              const SizedBox(height: 12),
              _ZoneRow(
                name: _zoneId == null
                    ? (widget.changeZone?.name ?? "Customer's price file")
                    : (_changed?.name ?? (_choices == null && !_choicesFailed ? '…' : 'Price file #$_zoneId')),
                changed: _zoneId != null,
                // Change waits for the list; a failed load offers it again as a retry.
                onChange: widget.changeZone == null
                    ? null
                    : _choices != null
                    ? _changeZone
                    : _choicesFailed
                    ? _loadChoices
                    : null,
                loading: widget.changeZone != null && _choices == null && !_choicesFailed,
                retry: _choicesFailed,
              ),
            ],
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                if (_filePrice != null)
                  ChoiceChip(
                    label: Text('${_zoneId == null ? 'Zone' : 'Price file'} ${gbp(_filePrice!)}'),
                    selected: current == _filePrice,
                    onSelected: (_) => _usePrice(_filePrice!),
                  ),
                if (widget.customerPrice != null)
                  ChoiceChip(
                    label: Text('Customer ${gbp(widget.customerPrice!)}'),
                    selected: current == widget.customerPrice,
                    onSelected: (_) => _usePrice(widget.customerPrice!),
                  ),
              ],
            ),
            if (_error != null) ...[
              const SizedBox(height: 10),
              Text(_error!, style: const TextStyle(color: Color(0xFFDC2626), fontSize: 13)),
            ],
            const SizedBox(height: 16),
            Row(
              children: [
                if (!widget.adding) ...[
                  Expanded(
                    child: SalesButton(
                      label: 'Remove',
                      primary: false,
                      onPressed: () => Navigator.of(context).pop(const LineResult.remove()),
                    ),
                  ),
                  const SizedBox(width: 10),
                ],
                Expanded(
                  flex: 2,
                  child: SalesButton(label: widget.adding ? 'Add to order' : 'Done', onPressed: _ok),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// The line sheet's "Price file" row: the file the line is priced from, and Change.
class _ZoneRow extends StatelessWidget {
  final String name;
  final bool changed;
  final bool loading;
  final bool retry;
  final VoidCallback? onChange;
  const _ZoneRow({required this.name, required this.changed, this.loading = false, this.retry = false, this.onChange});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 6, 4, 6),
      decoration: BoxDecoration(
        color: changed ? const Color(0xFFEFF6FF) : const Color(0xFFF8FAFC),
        border: Border.all(color: changed ? const Color(0xFFBFDBFE) : const Color(0xFFE5E9EF)),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  changed ? 'Price file · this line only' : 'Price file',
                  style: const TextStyle(fontSize: 11, color: Color(0xFF556070)),
                ),
                Text(name, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
              ],
            ),
          ),
          if (loading)
            const Padding(
              padding: EdgeInsets.symmetric(horizontal: 14),
              child: SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)),
            )
          else if (onChange != null)
            TextButton(onPressed: onChange, child: Text(retry ? 'Retry' : 'Change')),
        ],
      ),
    );
  }
}

/// Every price file with the product's price in it, the customer's own first.
/// One without a price for the product can't be picked.
class _ZoneSheet extends StatelessWidget {
  final Product product;
  final List<ZoneChoice> choices;
  final int customerZoneId;
  final int currentZoneId;
  const _ZoneSheet({
    required this.product,
    required this.choices,
    required this.customerZoneId,
    required this.currentZoneId,
  });

  @override
  Widget build(BuildContext context) {
    final rows = [
      ...choices.where((c) => c.zoneId == customerZoneId),
      ...choices.where((c) => c.zoneId != customerZoneId),
    ];
    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.75),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(18, 0, 18, 10),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Price file · ${product.name}',
                    style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 2),
                  const Text(
                    "Prices this line from the file you pick, on this order only. The customer's own file stays as it is.",
                    style: TextStyle(fontSize: 12, color: Color(0xFF556070)),
                  ),
                ],
              ),
            ),
            const Divider(height: 1, color: Color(0xFFE5E9EF)),
            Flexible(
              child: ListView.separated(
                shrinkWrap: true,
                itemCount: rows.length,
                separatorBuilder: (_, _) => const Divider(height: 1, color: Color(0xFFE5E9EF)),
                itemBuilder: (_, i) {
                  final c = rows[i];
                  final own = c.zoneId == customerZoneId;
                  final current = c.zoneId == currentZoneId;
                  return ListTile(
                    enabled: c.price != null,
                    minTileHeight: 52,
                    // Drawn, not an icon: a patch keeps the release's icon font, which
                    // has no unchecked radio in it.
                    leading: Container(
                      width: 18,
                      height: 18,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        border: Border.all(
                          color: current ? SalesHeader.navy : const Color(0xFF9AA6B8),
                          width: current ? 5.5 : 2,
                        ),
                      ),
                    ),
                    title: Text(c.name, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
                    subtitle: own
                        ? const Text("Customer's price file", style: TextStyle(fontSize: 12, color: Color(0xFF1D4ED8)))
                        : null,
                    trailing: Text(
                      c.price != null ? gbp(c.price!) : 'No price',
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: c.price != null ? FontWeight.w600 : FontWeight.w400,
                        color: c.price != null ? const Color(0xFF0F172A) : const Color(0xFF9AA6B8),
                      ),
                    ),
                    onTap: () => Navigator.of(context).pop(c),
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}
