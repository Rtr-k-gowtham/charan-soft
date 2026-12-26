<?php
// backend/controllers/PurchaseOrderController.php
declare(strict_types=1);

require_once __DIR__ . '/../core/Response.php';
require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/../core/AuditLogger.php';
require_once __DIR__ . '/ProductionController.php';

class PurchaseOrderController {
    private function ensurePOItemLifecycle(PDO $pdo): void {
        // A removed PO line must remain auditable while no longer contributing to
        // active PO quantities or material groups.
        try { $pdo->exec("ALTER TABLE purchase_order_items ADD COLUMN deleted_at DATETIME NULL"); } catch (Exception $e) {}
        try { $pdo->exec("ALTER TABLE purchase_order_items ADD COLUMN removal_reason VARCHAR(255) NULL"); } catch (Exception $e) {}
    }
    private function enrichPaymentStatus(array &$po): void {
        $payable = round((float)($po['net_amount'] ?? 0), 2);
        $paid = round((float)($po['paid_amount'] ?? 0), 2);
        $balance = round(max(0.0, $payable - $paid), 2);
        $po['balance_amount'] = $balance;
        $dueDate = !empty($po['payment_due_date']) ? $po['payment_due_date'] : null;
        $today = date('Y-m-d');

        if ($balance <= 0.01 && $payable > 0) {
            $po['payment_status'] = 'Settled';
        } elseif (!empty($dueDate) && $dueDate !== '0000-00-00' && $dueDate < $today && $balance > 0.01) {
            $po['payment_status'] = 'Overdue';
        } elseif ($paid > 0.01 && $balance > 0.01) {
            $po['payment_status'] = 'Partially Paid';
        } else {
            $po['payment_status'] = 'Unpaid';
        }
    }

    public function index(): void {
        try {
            $pdo = Database::getConnection();
            $this->ensurePOItemLifecycle($pdo);
            try {
                $pdo->exec("ALTER TABLE purchase_orders ADD COLUMN production_order_id INT NULL");
            } catch (Exception $alterEx) {}

            $stmt = $pdo->query("
                SELECT po.*, 
                       c.name as category_name, 
                       s.name as supplier_name, 
                       s.code as supplier_code,
                       s.phone as supplier_phone,
                       s.email as supplier_email,
                       s.address as supplier_address,
                       s.contact_person as supplier_contact,
                       s.gstin as supplier_gstin,
                       pro.order_number as production_order_number,
                       pro.title as production_order_title
                FROM purchase_orders po
                LEFT JOIN categories c ON po.category_id = c.id
                LEFT JOIN suppliers s ON po.supplier_id = s.id
                LEFT JOIN production_orders pro ON po.production_order_id = pro.id
                WHERE po.deleted_at IS NULL
                ORDER BY po.id DESC
            ");
            $orders = $stmt->fetchAll();

            foreach ($orders as &$po) {
                $st = strtolower(trim((string)($po['status'] ?? '')));
                if ($st === 'draft') {
                    $po['status'] = 'Draft';
                } elseif ($st === 'cancelled') {
                    $po['status'] = 'Cancelled';
                } else {
                    $po['status'] = 'Ordered';
                }
                try {
                    $iStmt = $pdo->prepare("SELECT * FROM purchase_order_items WHERE purchase_order_id = ? AND deleted_at IS NULL ORDER BY id ASC");
                    $iStmt->execute([$po['id']]);
                    $items = $iStmt->fetchAll();
                    foreach ($items as &$poi) {
                        if (!empty($poi['dynamic_data'])) {
                            $dyn = json_decode($poi['dynamic_data'], true);
                            if (is_array($dyn)) {
                                foreach ($dyn as $k => $v) {
                                    if (!array_key_exists($k, $poi) || $poi[$k] === null || $poi[$k] === '') {
                                        $poi[$k] = $v;
                                    }
                                }
                            }
                        }
                        if (empty($poi['accessory_name']) && !empty($poi['item_description'])) {
                            $poi['accessory_name'] = $poi['item_description'];
                        }
                        if (empty($poi['item_description']) && !empty($poi['accessory_name'])) {
                            $poi['item_description'] = $poi['accessory_name'];
                        }
                        if (!empty($poi['item_description'])) {
                            $poi['item_description'] = trim(preg_replace('/\s*\[[A-Za-z0-9_-]+\]\s*/', ' ', (string)$poi['item_description']));
                        }
                        if (!empty($poi['accessory_name'])) {
                            $poi['accessory_name'] = trim(preg_replace('/\s*\[[A-Za-z0-9_-]+\]\s*/', ' ', (string)$poi['accessory_name']));
                        }
                        if (!empty($poi['description'])) {
                            $poi['description'] = trim(preg_replace('/\s*\[[A-Za-z0-9_-]+\]\s*/', ' ', (string)$poi['description']));
                        }
                    }
                    $po['items'] = $items;
                } catch (Exception $ie) {
                    $po['items'] = [];
                }

                try {
                    $pStmt = $pdo->prepare("SELECT * FROM purchase_payments WHERE purchase_order_id = ? ORDER BY id DESC");
                    $pStmt->execute([$po['id']]);
                    $po['payments'] = $pStmt->fetchAll();
                } catch (Exception $pe) {
                    $po['payments'] = [];
                }

                try {
                    $rStmt = $pdo->prepare("SELECT * FROM purchase_receipts WHERE purchase_order_id = ? ORDER BY id DESC");
                    $rStmt->execute([$po['id']]);
                    $po['receipts'] = $rStmt->fetchAll();
                } catch (Exception $re) {
                    $po['receipts'] = [];
                }

                $this->enrichPaymentStatus($po);
                $po['terms'] = $this->fetchPOTerms($pdo, (int)$po['id']);
            }

            Response::success($orders);
        } catch (Exception $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function store(): void {
        $data = json_decode(file_get_contents('php://input'), true) ?? [];
        $categoryId = (int)($data['category_id'] ?? 0);
        $supplierId = (int)($data['supplier_id'] ?? 0);
        $items = $data['items'] ?? [];

        if (empty($items)) {
            Response::error("At least one item line is required", 422);
            return;
        }

        try {
            $pdo = Database::getConnection();
            $this->ensurePOItemLifecycle($pdo);

            // Auto-fallback category if missing or zero
            if (!$categoryId) {
                $cRow = $pdo->query("SELECT id FROM categories WHERE (status = 'active' OR status IS NULL) ORDER BY sort_order ASC, id ASC LIMIT 1")->fetch();
                if ($cRow) {
                    $categoryId = (int)$cRow['id'];
                } else {
                    $cRow2 = $pdo->query("SELECT id FROM categories ORDER BY id ASC LIMIT 1")->fetch();
                    if ($cRow2) $categoryId = (int)$cRow2['id'];
                }
            }

            // Auto-fallback supplier if missing or zero
            if (!$supplierId) {
                $sRow = $pdo->query("SELECT id FROM suppliers ORDER BY id ASC LIMIT 1")->fetch();
                if ($sRow) {
                    $supplierId = (int)$sRow['id'];
                } else {
                    // Create default general supplier if none exist
                    $pdo->query("INSERT INTO suppliers (name, contact_person, phone, email, address, status) VALUES ('General Supplier', 'Manager', '9876543210', 'supplier@cheransoftgoods.in', 'Tirupur, Tamil Nadu', 'active')");
                    $supplierId = (int)$pdo->lastInsertId();
                }
            }

            // Pre-transaction setup: Ensure schema tables exist and detect columns OUTSIDE transaction
            // (In MySQL, executing DDL statements like CREATE TABLE causes an immediate implicit commit)
            $this->ensurePOTermsTable($pdo);
            try {
                $pdo->exec("ALTER TABLE purchase_orders ADD COLUMN production_order_id INT NULL");
            } catch (Exception $alterEx) {}

            // Dynamically detect existing columns in purchase_orders & purchase_order_items to prevent schema mismatch
            $poCols = $pdo->query("DESCRIBE purchase_orders")->fetchAll(PDO::FETCH_COLUMN);
            $poiCols = $pdo->query("DESCRIBE purchase_order_items")->fetchAll(PDO::FETCH_COLUMN);

            // Prevent duplicate PO creation for the same production order, category, and supplier group
            $prodOrderId = !empty($data['production_order_id']) ? (int)$data['production_order_id'] : null;
            if ($prodOrderId && $categoryId && $supplierId && empty($data['allow_duplicate']) && empty($data['is_additional_po']) && empty($data['parent_po_id'])) {
                $hasDel = in_array('deleted_at', $poCols);
                $dupSql = "SELECT id, po_number, status FROM purchase_orders WHERE production_order_id = ? AND category_id = ? AND supplier_id = ?" . ($hasDel ? " AND deleted_at IS NULL" : "");
                $dupStmt = $pdo->prepare($dupSql);
                $dupStmt->execute([$prodOrderId, $categoryId, $supplierId]);
                $existingPO = $dupStmt->fetch();
                if ($existingPO) {
                    Response::error("A purchase order (" . $existingPO['po_number'] . ") already exists for this supplier and category group.", 409);
                    return;
                }
            }

            $this->ensureExcludedMaterialsTable($pdo);
            $pdo->beginTransaction();

            // Ensure business timezone is set to Asia/Kolkata
            if (!date_default_timezone_get() || date_default_timezone_get() === 'UTC') {
                date_default_timezone_set('Asia/Kolkata');
            }

            $poDate = !empty($data['po_date']) ? $data['po_date'] : date('Y-m-d');
            $dueDate = $data['delivery_due_date'] ?? date('Y-m-d', strtotime('+15 days'));

            // Server-side calculation
            $subtotal = 0.0;
            $totalTax = 0.0;

            foreach ($items as &$item) {
                $qty = (float)($item['quantity'] ?? $item['qty'] ?? 0);
                $rate = (float)($item['rate'] ?? 0);
                $taxPct = (float)($item['tax_percent'] ?? 5.0);

                $taxable = round($qty * $rate, 2);
                $taxAmt = round($taxable * ($taxPct / 100), 2);
                $net = round($taxable + $taxAmt, 2);

                $item['_taxable'] = $taxable;
                $item['_tax_amount'] = $taxAmt;
                $item['_net'] = $net;

                $subtotal += $taxable;
                $totalTax += $taxAmt;
            }
            $netTotal = round($subtotal + $totalTax, 2);

            // Determine PO prefix: if linked to a Production Order, use PO-{OrderID}-{Seq} (e.g. PO-001-01)
            $prefix = null;
            $seqRegex = null;
            $prodOrderIdForPrefix = !empty($data['production_order_id']) ? (int)$data['production_order_id'] : 0;
            if ($prodOrderIdForPrefix > 0) {
                $ordNoStmt = $pdo->prepare("SELECT order_number FROM production_orders WHERE id = ?");
                $ordNoStmt->execute([$prodOrderIdForPrefix]);
                $ordNoRaw = trim((string)($ordNoStmt->fetchColumn() ?: ''));
                if ($ordNoRaw !== '') {
                    $ordToken = preg_replace('/^ORD-/i', '', $ordNoRaw);
                    $ordToken = preg_replace('/\s+/', '-', trim((string)$ordToken));
                    if ($ordToken !== '') {
                        $prefix = 'PO-' . $ordToken . '-';
                        $seqRegex = '/^PO-' . preg_quote($ordToken, '/') . '-(\d+)$/';
                    }
                }
            }

            if ($prefix === null) {
                // Fallback for standalone POs: date prefix in DDMMYY format
                $dateParts = explode('-', $poDate);
                if (count($dateParts) === 3) {
                    $yy = substr($dateParts[0], -2);
                    $mm = str_pad($dateParts[1], 2, '0', STR_PAD_LEFT);
                    $dd = str_pad($dateParts[2], 2, '0', STR_PAD_LEFT);
                    $dateFormatted = $dd . $mm . $yy;
                } else {
                    $dateFormatted = date('dmy', strtotime($poDate) ?: time());
                }
                $prefix = 'PO-' . $dateFormatted . '-';
                $seqRegex = '/^PO-' . preg_quote($dateFormatted, '/') . '-(\d+)$/';
            }

            $poId = null;
            $poNumber = null;
            $maxAttempts = 5;

            for ($attempt = 1; $attempt <= $maxAttempts; $attempt++) {
                // Lock and query highest sequence for this prefix
                $seqStmt = $pdo->prepare("SELECT po_number FROM purchase_orders WHERE po_number LIKE :prefix ORDER BY id DESC FOR UPDATE");
                $seqStmt->execute([':prefix' => $prefix . '%']);
                $existingNumbers = $seqStmt->fetchAll(PDO::FETCH_COLUMN);

                $maxSeq = 0;
                foreach ($existingNumbers as $num) {
                    if (preg_match($seqRegex, $num, $matches)) {
                        $val = (int)$matches[1];
                        if ($val > $maxSeq) {
                            $maxSeq = $val;
                        }
                    }
                }

                $nextSeq = $maxSeq + 1;
                $poNumber = $prefix . str_pad((string)$nextSeq, 2, '0', STR_PAD_LEFT);

                // When created/issued from PO stage or requested as Ordered, directly create as 'Ordered'
                $rawStatus = !empty($data['status']) ? trim((string)$data['status']) : 'Draft';
                $poStatus = in_array(strtolower($rawStatus), ['ordered', 'issued']) ? 'Ordered' : 'Draft';
                $now = date('Y-m-d H:i:s');
                $orderedAt = ($poStatus === 'Ordered') ? $now : null;
                $paymentDueDate = ($poStatus === 'Ordered') ? date('Y-m-d', strtotime('+15 days')) : null;

                $poCandidates = [
                    'po_number' => $poNumber,
                    'production_order_id' => !empty($data['production_order_id']) ? (int)$data['production_order_id'] : null,
                    'parent_po_id' => !empty($data['parent_po_id']) ? (int)$data['parent_po_id'] : null,
                    'category_id' => $categoryId,
                    'supplier_id' => $supplierId,
                    'po_date' => $poDate,
                    'delivery_due_date' => $dueDate,
                    'subtotal' => $subtotal,
                    'tax_amount' => $totalTax,
                    'net_amount' => $netTotal,
                    'paid_amount' => 0.00,
                    'balance_amount' => $netTotal,
                    'payment_status' => 'Not Paid',
                    'status' => $poStatus,
                    'ordered_at' => $orderedAt,
                    'payment_due_date' => $paymentDueDate,
                    'remarks' => $data['remarks'] ?? null
                ];

                $insertPoCols = [];
                $insertPoPlaceholders = [];
                $insertPoParams = [];
                foreach ($poCandidates as $col => $val) {
                    if (in_array($col, $poCols)) {
                        $insertPoCols[] = "`$col`";
                        $insertPoPlaceholders[] = ":$col";
                        $insertPoParams[":$col"] = $val;
                    }
                }

                try {
                    $stmt = $pdo->prepare("INSERT INTO purchase_orders (" . implode(', ', $insertPoCols) . ") VALUES (" . implode(', ', $insertPoPlaceholders) . ")");
                    $stmt->execute($insertPoParams);
                    $poId = (int)$pdo->lastInsertId();
                    break;
                } catch (PDOException $ex) {
                    // In case of race condition triggering unique constraint (SQLSTATE 23000 / Error 1062)
                    if (($ex->getCode() == 23000 || ($ex->errorInfo[1] ?? 0) === 1062) && $attempt < $maxAttempts) {
                        continue;
                    }
                    throw $ex;
                }
            }

            foreach ($items as $idx => $it) {
                if (empty($it['order_no'])) {
                    $it['order_no'] = 'ORD-' . str_pad((string)($idx + 1), 3, '0', STR_PAD_LEFT);
                }
                $desc = $it['item_description'] ?? $it['description'] ?? $it['accessory_name'] ?? 'Textile Material';
                $desc = trim(preg_replace('/\s*\[[A-Za-z0-9_-]+\]\s*/', ' ', (string)$desc));
                if (empty($it['accessory_name']) && !empty($desc)) {
                    $it['accessory_name'] = $desc;
                }
                if (empty($it['item_description']) && !empty($desc)) {
                    $it['item_description'] = $desc;
                }
                $rowCandidates = [
                    'purchase_order_id' => $poId,
                    'material_id' => !empty($it['material_id']) ? (int)$it['material_id'] : null,
                    'line_number' => $idx + 1,
                    'order_no' => $it['order_no'],
                    'item_description' => $desc,
                    'description' => $desc,
                    'spec' => $it['spec'] ?? null,
                    'uom' => $it['uom'] ?? 'KG',
                    'quantity' => (float)($it['quantity'] ?? $it['qty'] ?? 0),
                    'weight_kg' => !empty($it['weight_kg']) ? (float)$it['weight_kg'] : null,
                    'received_quantity' => 0.00,
                    'rate' => (float)($it['rate'] ?? 0),
                    'taxable_amount' => $it['_taxable'] ?? 0,
                    'tax_percent' => (float)($it['tax_percent'] ?? 5.0),
                    'tax_amount' => $it['_tax_amount'] ?? 0,
                    'net_amount' => $it['_net'] ?? 0,
                    'dynamic_data' => json_encode($it)
                ];

                $rCols = [];
                $rPlaceholders = [];
                $rParams = [];
                foreach ($rowCandidates as $c => $v) {
                    if (in_array($c, $poiCols)) {
                        $rCols[] = "`$c`";
                        $rPlaceholders[] = "?";
                        $rParams[] = $v;
                    }
                }

                $itemStmt = $pdo->prepare("INSERT INTO purchase_order_items (" . implode(', ', $rCols) . ") VALUES (" . implode(', ', $rPlaceholders) . ")");
                $itemStmt->execute($rParams);
            }

            // If linked to a production order, auto-advance its items from Stage 1 to Stage 2 (PO)
            if (!empty($data['production_order_id'])) {
                try {
                    $pOrdId = (int)$data['production_order_id'];
                    $stgStmt = $pdo->query("SELECT id FROM production_stages WHERE code = 'PO' OR name LIKE '%Purchase Order%' ORDER BY sequence_order ASC LIMIT 1");
                    $poStageId = $stgStmt ? $stgStmt->fetchColumn() : null;
                    if ($poStageId) {
                        $updatePoi = $pdo->prepare("UPDATE production_order_items SET current_stage_id = ? WHERE production_order_id = ? AND (current_stage_id = 1 OR current_stage_id IN (SELECT id FROM production_stages WHERE sequence_order < 2))");
                        $updatePoi->execute([$poStageId, $pOrdId]);
                    }
                } catch (\Throwable $exIgnore) {
                    // Stage auto-advance non-fatal
                }
            }

            // Save PO Terms snapshot (without invoking DDL inside transaction)
            $poTerms = $data['terms'] ?? null;
            if (!empty($poTerms) && is_array($poTerms)) {
                $this->savePOTerms($pdo, $poId, $poTerms);
            } else {
                // If no specific terms were passed in payload, snapshot category defaults
                $catTermsStmt = $pdo->prepare("SELECT term_key, title, content, display_order, is_active FROM category_terms WHERE category_id = ? AND is_active = 1 ORDER BY display_order ASC");
                $catTermsStmt->execute([$categoryId]);
                $catTerms = $catTermsStmt->fetchAll(PDO::FETCH_ASSOC);
                if (!empty($catTerms)) {
                    $this->savePOTerms($pdo, $poId, $catTerms);
                }
            }

            // Record any excluded/removed materials before issuing PO
            if (!empty($data['excluded_materials']) && is_array($data['excluded_materials']) && !empty($data['production_order_id'])) {
                $this->recordExcludedMaterials($pdo, (int)$data['production_order_id'], $poId, $poNumber, $data['excluded_materials'], false);
            }

            // If materials were previously excluded and are now ordered in this PO, remove them from excluded tracking
            if (!empty($data['production_order_id'])) {
                $pOrdId = (int)$data['production_order_id'];
                foreach ($items as $it) {
                    $matId = !empty($it['material_id']) ? (int)$it['material_id'] : null;
                    $matDesc = trim((string)($it['item_description'] ?? ($it['accessory_name'] ?? ($it['description'] ?? ''))));
                    if ($matId) {
                        $pdo->prepare("DELETE FROM po_excluded_materials WHERE production_order_id = ? AND material_id = ?")->execute([$pOrdId, $matId]);
                    }
                    if (!empty($matDesc)) {
                        $pdo->prepare("DELETE FROM po_excluded_materials WHERE production_order_id = ? AND LOWER(TRIM(material_name)) = LOWER(?)")->execute([$pOrdId, $matDesc]);
                    }
                }
            }

            if ($pdo->inTransaction()) {
                $pdo->commit();
            }
            AuditLogger::log('PurchaseOrders', 'CREATE', $poId, null, ['po_number' => $poNumber, 'status' => $poStatus, 'net_amount' => $netTotal]);
            Response::success(['id' => $poId, 'po_number' => $poNumber, 'status' => $poStatus], "Purchase Order created successfully", 201);
        } catch (Exception $e) {
            if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
            Response::error($e->getMessage(), 500);
        }
    }

    public function update(int $poId): void {
        $data = json_decode(file_get_contents('php://input'), true) ?? [];
        $items = $data['items'] ?? [];

        if (empty($items)) {
            Response::error("At least one item line is required", 422);
            return;
        }

        try {
            $pdo = Database::getConnection();
            $this->ensurePOItemLifecycle($pdo);
            $this->ensurePOTermsTable($pdo);
            $poCols = $pdo->query("DESCRIBE purchase_orders")->fetchAll(PDO::FETCH_COLUMN);
            $poiCols = $pdo->query("DESCRIBE purchase_order_items")->fetchAll(PDO::FETCH_COLUMN);

            $this->ensureExcludedMaterialsTable($pdo);
            $pdo->beginTransaction();

            $stmt = $pdo->prepare("SELECT * FROM purchase_orders WHERE id = ? FOR UPDATE");
            $stmt->execute([$poId]);
            $po = $stmt->fetch();

            if (!$po) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                Response::error("Purchase Order not found", 404);
                return;
            }

            $currentStatus = strtolower(trim((string)($po['status'] ?? '')));
            if (!in_array($currentStatus, ['draft', 'cancelled', 'ordered'], true)) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                Response::error("Only Draft, Ordered, or Cancelled purchase orders can be edited.", 422);
                return;
            }

            // Categories & Suppliers
            $categoryId = !empty($data['category_id']) ? (int)$data['category_id'] : (int)$po['category_id'];
            $supplierId = !empty($data['supplier_id']) ? (int)$data['supplier_id'] : (int)$po['supplier_id'];
            $poDate = !empty($data['po_date']) ? $data['po_date'] : $po['po_date'];
            $dueDate = !empty($data['delivery_due_date']) ? $data['delivery_due_date'] : $po['delivery_due_date'];
            $remarks = array_key_exists('remarks', $data) ? $data['remarks'] : $po['remarks'];

            // Server-side calculation
            $subtotal = 0.0;
            $totalTax = 0.0;

            foreach ($items as &$item) {
                $qty = (float)($item['quantity'] ?? $item['qty'] ?? 0);
                $rate = (float)($item['rate'] ?? 0);
                $taxPct = (float)($item['tax_percent'] ?? 5.0);

                $taxable = round($qty * $rate, 2);
                $taxAmt = round($taxable * ($taxPct / 100), 2);
                $net = round($taxable + $taxAmt, 2);

                $item['_taxable'] = $taxable;
                $item['_tax_amount'] = $taxAmt;
                $item['_net'] = $net;

                $subtotal += $taxable;
                $totalTax += $taxAmt;
            }
            $netTotal = round($subtotal + $totalTax, 2);
            $paidAmt = (float)($po['paid_amount'] ?? 0);
            $balanceAmt = round($netTotal - $paidAmt, 2);

            $updateCandidates = [
                'category_id' => $categoryId,
                'supplier_id' => $supplierId,
                'production_order_id' => array_key_exists('production_order_id', $data) ? (!empty($data['production_order_id']) ? (int)$data['production_order_id'] : null) : ($po['production_order_id'] ?? null),
                'po_date' => $poDate,
                'delivery_due_date' => $dueDate,
                'subtotal' => $subtotal,
                'tax_amount' => $totalTax,
                'net_amount' => $netTotal,
                'balance_amount' => $balanceAmt,
                'remarks' => $remarks
            ];

            $updateSets = [];
            $updateParams = [];
            foreach ($updateCandidates as $col => $val) {
                if (in_array($col, $poCols)) {
                    $updateSets[] = "`$col` = :$col";
                    $updateParams[":$col"] = $val;
                }
            }
            $updateParams[':po_id'] = $poId;

            if (!empty($updateSets)) {
                $upStmt = $pdo->prepare("UPDATE purchase_orders SET " . implode(', ', $updateSets) . " WHERE id = :po_id");
                $upStmt->execute($updateParams);
            }

            // Preserve the draft PO's historical lines.  Removed lines are soft
            // deleted and therefore immediately return to unordered tracking.
            $delStmt = $pdo->prepare("UPDATE purchase_order_items SET deleted_at = NOW(), removal_reason = 'Removed from draft PO before issuance' WHERE purchase_order_id = ? AND deleted_at IS NULL");
            $delStmt->execute([$poId]);

            foreach ($items as $idx => $it) {
                if (empty($it['order_no'])) {
                    $it['order_no'] = 'ORD-' . str_pad((string)($idx + 1), 3, '0', STR_PAD_LEFT);
                }
                $desc = $it['item_description'] ?? $it['description'] ?? $it['accessory_name'] ?? 'Textile Material';
                $desc = trim(preg_replace('/\s*\[[A-Za-z0-9_-]+\]\s*/', ' ', (string)$desc));
                if (empty($it['accessory_name']) && !empty($desc)) {
                    $it['accessory_name'] = $desc;
                }
                if (empty($it['item_description']) && !empty($desc)) {
                    $it['item_description'] = $desc;
                }
                $rowCandidates = [
                    'purchase_order_id' => $poId,
                    'material_id' => !empty($it['material_id']) ? (int)$it['material_id'] : null,
                    'line_number' => $idx + 1,
                    'order_no' => $it['order_no'],
                    'item_description' => $desc,
                    'description' => $desc,
                    'spec' => $it['spec'] ?? null,
                    'uom' => $it['uom'] ?? 'KG',
                    'quantity' => (float)($it['quantity'] ?? $it['qty'] ?? 0),
                    'weight_kg' => !empty($it['weight_kg']) ? (float)$it['weight_kg'] : null,
                    'received_quantity' => (float)($it['received_quantity'] ?? 0),
                    'rate' => (float)($it['rate'] ?? 0),
                    'taxable_amount' => $it['_taxable'] ?? 0,
                    'tax_percent' => (float)($it['tax_percent'] ?? 5.0),
                    'tax_amount' => $it['_tax_amount'] ?? 0,
                    'net_amount' => $it['_net'] ?? 0,
                    'dynamic_data' => json_encode($it)
                ];

                $rCols = [];
                $rPlaceholders = [];
                $rParams = [];
                foreach ($rowCandidates as $c => $v) {
                    if (in_array($c, $poiCols)) {
                        $rCols[] = "`$c`";
                        $rPlaceholders[] = "?";
                        $rParams[] = $v;
                    }
                }

                $itemStmt = $pdo->prepare("INSERT INTO purchase_order_items (" . implode(', ', $rCols) . ") VALUES (" . implode(', ', $rPlaceholders) . ")");
                $itemStmt->execute($rParams);
            }

            // Save PO Terms snapshot if provided in update payload
            if (array_key_exists('terms', $data) && is_array($data['terms'])) {
                $this->savePOTerms($pdo, $poId, $data['terms']);
            }

            // Record any excluded/removed materials when editing PO
            if (!empty($data['excluded_materials']) && is_array($data['excluded_materials'])) {
                $pOrdId = !empty($data['production_order_id']) ? (int)$data['production_order_id'] : (int)($po['production_order_id'] ?? 0);
                if ($pOrdId > 0) {
                    $this->recordExcludedMaterials($pdo, $pOrdId, $poId, $po['po_number'], $data['excluded_materials'], false);
                }
            }

            if ($pdo->inTransaction()) {
                $pdo->commit();
            }
            $statusPreserved = ($currentStatus === 'cancelled') ? 'Cancelled' : 'Draft';
            AuditLogger::log('PurchaseOrders', 'UPDATE', $poId, ['old_net_amount' => $po['net_amount']], ['net_amount' => $netTotal, 'items_count' => count($items), 'status' => $statusPreserved]);
            Response::success([
                'id' => $poId,
                'po_number' => $po['po_number'],
                'status' => $statusPreserved,
                'net_amount' => $netTotal
            ], "Purchase Order updated successfully");
        } catch (Exception $e) {
            if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
            Response::error($e->getMessage(), 500);
        }
    }

    public function addPayment(int $poId): void {
        $data = json_decode(file_get_contents('php://input'), true) ?? [];
        $amount = (float)($data['amount'] ?? 0);
        $mode = $data['payment_mode'] ?? 'NEFT';
        $refNo = $data['reference_number'] ?? '';

        if ($amount <= 0) {
            Response::error("Payment amount must be greater than zero", 422);
            return;
        }

        try {
            $pdo = Database::getConnection();
            $pdo->beginTransaction();

            $stmt = $pdo->prepare("SELECT * FROM purchase_orders WHERE id = ? FOR UPDATE");
            $stmt->execute([$poId]);
            $po = $stmt->fetch();

            if (!$po) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                Response::error("Purchase Order not found", 404);
                return;
            }

            $currentStatus = strtolower(trim((string)($po['status'] ?? '')));
            if ($currentStatus !== 'ordered') {
                if ($pdo->inTransaction()) $pdo->rollBack();
                Response::error("Cannot record payments against a {$po['status']} Purchase Order. Only active Ordered POs can receive payments.", 422);
                return;
            }

            if ($amount > (float)$po['balance_amount']) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                Response::error("Payment amount (₹{$amount}) cannot exceed outstanding balance (₹{$po['balance_amount']})", 422);
                return;
            }

            $receiptNo = 'PAY-' . strtoupper(substr($mode, 0, 3)) . '-' . rand(1000, 9999);
            $pStmt = $pdo->prepare("
                INSERT INTO purchase_payments (purchase_order_id, receipt_number, payment_date, amount, payment_mode, reference_number, notes)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            ");
            $pStmt->execute([
                $poId,
                $receiptNo,
                $data['payment_date'] ?? date('Y-m-d'),
                $amount,
                $mode,
                $refNo,
                $data['notes'] ?? null
            ]);

            $newPaid = round((float)$po['paid_amount'] + $amount, 2);
            $newBalance = round(max(0.0, (float)$po['net_amount'] - $newPaid), 2);
            $dueDate = !empty($po['payment_due_date']) ? $po['payment_due_date'] : null;
            $today = date('Y-m-d');

            if ($newBalance <= 0.01) {
                $newStatus = 'Settled';
            } elseif (!empty($dueDate) && $dueDate !== '0000-00-00' && $dueDate < $today && $newBalance > 0.01) {
                $newStatus = 'Overdue';
            } elseif ($newPaid > 0.01 && $newBalance > 0.01) {
                $newStatus = 'Partially Paid';
            } else {
                $newStatus = 'Unpaid';
            }

            $uStmt = $pdo->prepare("UPDATE purchase_orders SET paid_amount = ?, balance_amount = ?, payment_status = ? WHERE id = ?");
            $uStmt->execute([$newPaid, $newBalance, $newStatus, $poId]);

            if ($pdo->inTransaction()) {
                $pdo->commit();
            }
            AuditLogger::log('PurchasePayments', 'CREATE', $poId, ['balance' => $po['balance_amount']], ['new_balance' => $newBalance, 'paid' => $amount]);
            Response::success([
                'paid_amount' => $newPaid,
                'balance_amount' => $newBalance,
                'payment_status' => $newStatus
            ], "Payment recorded successfully");
        } catch (Exception $e) {
            if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
            Response::error($e->getMessage(), 500);
        }
    }

    public function receive(int $poId): void {
        $data = json_decode(file_get_contents('php://input'), true) ?? [];
        $receiptItems = $data['items'] ?? [];

        if (empty($receiptItems)) {
            Response::error("No items specified for receipt", 422);
            return;
        }

        try {
            $pdo = Database::getConnection();

            // Run any schema adjustments OUTSIDE transaction (DDL causes implicit commit in MySQL)
            try { $pdo->exec("ALTER TABLE purchase_receipts ADD COLUMN photo_url LONGTEXT NULL"); } catch (Exception $e) {}
            try { $pdo->exec("ALTER TABLE purchase_receipts ADD COLUMN received_by VARCHAR(255) NULL"); } catch (Exception $e) {}
            try { $pdo->exec("ALTER TABLE purchase_receipts ADD COLUMN condition_status VARCHAR(100) NULL"); } catch (Exception $e) {}

            $pdo->beginTransaction();

            $poStmt = $pdo->prepare("SELECT * FROM purchase_orders WHERE id = ? FOR UPDATE");
            $poStmt->execute([$poId]);
            $po = $poStmt->fetch();

            if (!$po) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                Response::error("Purchase Order not found", 404);
                return;
            }

            $currentStatus = strtolower(trim((string)($po['status'] ?? '')));
            if ($currentStatus !== 'ordered') {
                if ($pdo->inTransaction()) $pdo->rollBack();
                Response::error("Cannot receive materials against a {$po['status']} Purchase Order. Only active Ordered POs can receive materials.", 422);
                return;
            }

            $receiptNo = 'GRN-' . str_pad((string)rand(100, 99999), 5, '0', STR_PAD_LEFT);
            $grnStmt = $pdo->prepare("
                INSERT INTO purchase_receipts (receipt_no, purchase_order_id, receipt_date, delivery_challan_no, vehicle_no, remarks, photo_url, received_by, condition_status)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ");
            $grnStmt->execute([
                $receiptNo,
                $poId,
                $data['receipt_date'] ?? date('Y-m-d'),
                $data['delivery_challan_no'] ?? $data['challan_no'] ?? null,
                $data['vehicle_no'] ?? null,
                $data['remarks'] ?? 'Received',
                $data['photo_url'] ?? null,
                $data['received_by'] ?? null,
                $data['condition'] ?? $data['condition_status'] ?? 'Good & Verified'
            ]);
            $receiptId = (int)$pdo->lastInsertId();

            $allCompleted = true;

            foreach ($receiptItems as $ritem) {
                $poItemId = (int)($ritem['purchase_order_item_id'] ?? $ritem['item_id'] ?? 0);
                $qtyReceived = (float)($ritem['quantity_received'] ?? $ritem['received_quantity'] ?? 0);

                if ($qtyReceived < 0) {
                    if ($pdo->inTransaction()) $pdo->rollBack();
                    Response::error("Receive quantity cannot be negative.", 422);
                    return;
                }

                if ($qtyReceived <= 0) continue;

                // Update PO item received quantity with row lock
                $poiStmt = $pdo->prepare("SELECT * FROM purchase_order_items WHERE id = ? AND purchase_order_id = ? AND deleted_at IS NULL FOR UPDATE");
                $poiStmt->execute([$poItemId, $poId]);
                $poi = $poiStmt->fetch();

                if (!$poi) {
                    if ($pdo->inTransaction()) $pdo->rollBack();
                    Response::error("Line item #{$poItemId} not found on this Purchase Order", 404);
                    return;
                }

                $orderedQty = (float)$poi['quantity'];
                $alreadyReceived = (float)$poi['received_quantity'];
                $remainingQty = round(max(0.0, $orderedQty - $alreadyReceived), 4);

                if ($qtyReceived > ($remainingQty + 0.0001)) {
                    $itemDesc = !empty($poi['item_description']) ? $poi['item_description'] : "Item #{$poItemId}";
                    $uom = !empty($poi['uom']) ? $poi['uom'] : 'units';
                    if ($pdo->inTransaction()) $pdo->rollBack();
                    Response::error("Receive quantity for {$itemDesc} cannot exceed the remaining ordered quantity of {$remainingQty} {$uom}.", 422);
                    return;
                }

                $newReceived = (float)$poi['received_quantity'] + $qtyReceived;
                $updPoi = $pdo->prepare("UPDATE purchase_order_items SET received_quantity = ? WHERE id = ?");
                $updPoi->execute([$newReceived, $poItemId]);

                if ($newReceived < (float)$poi['quantity']) {
                    $allCompleted = false;
                }

                // Add to GRN items
                $griStmt = $pdo->prepare("
                    INSERT INTO purchase_receipt_items (purchase_receipt_id, purchase_order_item_id, material_id, quantity_received, weight_received, accepted_quantity, remarks)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                ");
                $griStmt->execute([
                    $receiptId,
                    $poItemId,
                    $poi['material_id'],
                    $qtyReceived,
                    $ritem['weight_received'] ?? null,
                    $qtyReceived,
                    $ritem['remarks'] ?? 'Goods checked'
                ]);

                // Resolve material ID if missing
                $matId = !empty($poi['material_id']) ? (int)$poi['material_id'] : 0;
                $itemDesc = !empty($poi['item_description']) ? trim((string)$poi['item_description']) : '';
                if (!$matId && !empty($itemDesc)) {
                    $findMat = $pdo->prepare("SELECT id FROM materials WHERE name = ? OR code = ? LIMIT 1");
                    $findMat->execute([$itemDesc, $itemDesc]);
                    $matId = (int)($findMat->fetchColumn() ?: 0);
                    if (!$matId) {
                        // Auto-register material in materials master to preserve inventory tracking
                        $nextCode = 'MAT-' . str_pad((string)(time() % 100000 + rand(1, 999)), 5, '0', STR_PAD_LEFT);
                        $insMat = $pdo->prepare("
                            INSERT INTO materials (category_id, supplier_id, code, name, uom, purchase_rate, tax_percent, min_stock_level, current_stock, status)
                            VALUES (?, ?, ?, ?, ?, ?, ?, 10.0, 0.0, 'active')
                        ");
                        $insMat->execute([
                            $po['category_id'] ?? 1,
                            $po['supplier_id'] ?? null,
                            $nextCode,
                            $itemDesc,
                            $poi['uom'] ?: 'KG',
                            $poi['rate'] ?: 0.0,
                            $poi['tax_percent'] ?: 5.0
                        ]);
                        $matId = (int)$pdo->lastInsertId();
                    }
                    if ($matId) {
                        $pdo->prepare("UPDATE purchase_order_items SET material_id = ? WHERE id = ?")->execute([$matId, $poItemId]);
                        $pdo->prepare("UPDATE purchase_receipt_items SET material_id = ? WHERE purchase_receipt_id = ? AND purchase_order_item_id = ?")->execute([$matId, $receiptId, $poItemId]);
                    }
                }

                // AUTOMATICALLY UPDATE INVENTORY & WRITE TO LEDGER!
                if ($matId > 0) {
                    $stockStmt = $pdo->prepare("SELECT current_quantity FROM stock_balances WHERE material_id = ? FOR UPDATE");
                    $stockStmt->execute([$matId]);
                    $row = $stockStmt->fetch(PDO::FETCH_ASSOC);
                    if ($row !== false) {
                        $oldStock = (float)$row['current_quantity'];
                    } else {
                        $mStockStmt = $pdo->prepare("SELECT current_stock FROM materials WHERE id = ? FOR UPDATE");
                        $mStockStmt->execute([$matId]);
                        $oldStock = (float)($mStockStmt->fetchColumn() ?: 0.0);
                    }
                    $newStock = $oldStock + $qtyReceived;

                    $updStock = $pdo->prepare("
                        INSERT INTO stock_balances (material_id, current_quantity, available_quantity)
                        VALUES (?, ?, ?)
                        ON DUPLICATE KEY UPDATE current_quantity = ?, available_quantity = ?
                    ");
                    $updStock->execute([$matId, $newStock, $newStock, $newStock, $newStock]);

                    // Update material current_stock column
                    $pdo->prepare("UPDATE materials SET current_stock = ? WHERE id = ?")->execute([$newStock, $matId]);

                    // Add Ledger Entry
                    $txStmt = $pdo->prepare("
                        INSERT INTO inventory_transactions (material_id, transaction_type, reference_type, reference_id, quantity, previous_stock, new_stock, notes)
                        VALUES (?, 'RECEIPT', 'Purchase Receipt', ?, ?, ?, ?, ?)
                    ");
                    $txStmt->execute([
                        $matId,
                        $receiptId,
                        $qtyReceived,
                        $oldStock,
                        $newStock,
                        "Received against PO #{$po['po_number']} (GRN #{$receiptNo})"
                    ]);
                }
            }

            // Note: PO status remains strictly 'Ordered' per two-status requirement ('Draft' | 'Ordered')
            $pdo->prepare("UPDATE purchase_orders SET status = 'Ordered' WHERE id = ?")->execute([$poId]);

            if ($pdo && $pdo->inTransaction()) {
                $pdo->commit();
            }
            AuditLogger::log('PurchaseReceipts', 'RECEIVE', $poId, null, ['grn' => $receiptNo, 'status' => 'Ordered']);
            Response::success([
                'receipt_no' => $receiptNo,
                'po_status' => 'Ordered'
            ], "Materials received and inventory updated successfully");
        } catch (Exception $e) {
            if ($pdo && $pdo->inTransaction()) $pdo->rollBack();
            Response::error($e->getMessage(), 500);
        }
    }

    public function receiptsList(): void {
        try {
            $pdo = Database::getConnection();
            $stmt = $pdo->query("
                SELECT pr.*, po.po_number, s.name as supplier_name,
                       (SELECT COUNT(*) FROM purchase_receipt_items pri WHERE pri.purchase_receipt_id = pr.id) as item_count,
                       (SELECT COALESCE(SUM(quantity_received), 0) FROM purchase_receipt_items pri WHERE pri.purchase_receipt_id = pr.id) as total_quantity
                FROM purchase_receipts pr
                JOIN purchase_orders po ON pr.purchase_order_id = po.id
                JOIN suppliers s ON po.supplier_id = s.id
                ORDER BY pr.id DESC
            ");
            Response::success($stmt->fetchAll());
        } catch (Exception $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function paymentsList(): void {
        try {
            $pdo = Database::getConnection();
            $stmt = $pdo->query("
                SELECT pp.*, po.po_number, s.name as supplier_name
                FROM purchase_payments pp
                JOIN purchase_orders po ON pp.purchase_order_id = po.id
                JOIN suppliers s ON po.supplier_id = s.id
                ORDER BY pp.id DESC
            ");
            Response::success($stmt->fetchAll());
        } catch (Exception $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function returnsList(): void {
        try {
            $pdo = Database::getConnection();
            $stmt = $pdo->query("
                SELECT pr.*, po.po_number, s.name as supplier_name, m.name as material_name, m.uom
                FROM purchase_returns pr
                JOIN purchase_orders po ON pr.purchase_order_id = po.id
                JOIN suppliers s ON po.supplier_id = s.id
                LEFT JOIN materials m ON pr.material_id = m.id
                ORDER BY pr.id DESC
            ");
            Response::success($stmt->fetchAll());
        } catch (Exception $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function storeReturn(): void {
        $data = json_decode(file_get_contents('php://input'), true) ?? [];
        $poId = (int)($data['purchase_order_id'] ?? 0);
        $materialId = (int)($data['material_id'] ?? 0);
        $qty = (float)($data['quantity'] ?? 0);
        $amount = (float)($data['amount'] ?? 0);
        $reason = trim($data['reason'] ?? 'Defective quality');

        if (!$poId || $qty <= 0) {
            Response::error("PO and valid return quantity are required", 422);
            return;
        }

        try {
            $pdo = Database::getConnection();
            $pdo->beginTransaction();

            $returnNo = 'RET-' . rand(1000, 9999);
            $debitNote = 'DN-' . rand(1000, 9999);

            $stmt = $pdo->prepare("
                INSERT INTO purchase_returns (return_number, purchase_order_id, material_id, return_date, quantity, amount, debit_note_no, reason, status)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Completed')
            ");
            $stmt->execute([
                $returnNo,
                $poId,
                $materialId ?: null,
                $data['return_date'] ?? date('Y-m-d'),
                $qty,
                $amount,
                $debitNote,
                $reason
            ]);
            $returnId = (int)$pdo->lastInsertId();

            if ($materialId > 0) {
                // Deduct from stock
                $pdo->prepare("UPDATE stock_balances SET current_quantity = GREATEST(0, current_quantity - ?) WHERE material_id = ?")->execute([$qty, $materialId]);
                $pdo->prepare("UPDATE materials SET current_stock = GREATEST(0, current_stock - ?) WHERE id = ?")->execute([$qty, $materialId]);
            }

            $pdo->commit();
            AuditLogger::log('PurchaseReturns', 'CREATE', $returnId, null, ['return_number' => $returnNo, 'amount' => $amount]);
            Response::success(['id' => $returnId, 'return_number' => $returnNo, 'debit_note_no' => $debitNote], "Purchase return recorded", 201);
        } catch (Exception $e) {
            if ($pdo && $pdo->inTransaction()) $pdo->rollBack();
            Response::error($e->getMessage(), 500);
        }
    }

    public function show(int $id): void {
        try {
            $pdo = Database::getConnection();
            $stmt = $pdo->prepare("
                SELECT po.*, 
                       c.name as category_name, 
                       s.name as supplier_name, 
                       s.code as supplier_code,
                       s.phone as supplier_phone,
                       s.email as supplier_email,
                       s.address as supplier_address,
                       s.contact_person as supplier_contact,
                       s.gstin as supplier_gstin,
                       pro.order_number as production_order_number,
                       pro.title as production_order_title
                FROM purchase_orders po
                LEFT JOIN categories c ON po.category_id = c.id
                LEFT JOIN suppliers s ON po.supplier_id = s.id
                LEFT JOIN production_orders pro ON po.production_order_id = pro.id
                WHERE po.id = ? AND po.deleted_at IS NULL
            ");
            $stmt->execute([$id]);
            $po = $stmt->fetch();

            if (!$po) {
                Response::error("Purchase Order not found", 404);
                return;
            }

            $st = strtolower(trim((string)($po['status'] ?? '')));
            if ($st === 'draft') {
                $po['status'] = 'Draft';
            } elseif ($st === 'cancelled') {
                $po['status'] = 'Cancelled';
            } else {
                $po['status'] = 'Ordered';
            }

            try {
                $iStmt = $pdo->prepare("SELECT * FROM purchase_order_items WHERE purchase_order_id = ? AND deleted_at IS NULL ORDER BY id ASC");
                $iStmt->execute([$po['id']]);
                $items = $iStmt->fetchAll();
                foreach ($items as &$poi) {
                    if (!empty($poi['dynamic_data'])) {
                        $dyn = json_decode($poi['dynamic_data'], true);
                        if (is_array($dyn)) {
                            foreach ($dyn as $k => $v) {
                                if (!array_key_exists($k, $poi) || $poi[$k] === null || $poi[$k] === '') {
                                    $poi[$k] = $v;
                                }
                            }
                        }
                    }
                    if (empty($poi['accessory_name']) && !empty($poi['item_description'])) {
                        $poi['accessory_name'] = $poi['item_description'];
                    }
                    if (empty($poi['item_description']) && !empty($poi['accessory_name'])) {
                        $poi['item_description'] = $poi['accessory_name'];
                    }
                    if (!empty($poi['item_description'])) {
                        $poi['item_description'] = trim(preg_replace('/\s*\[[A-Za-z0-9_-]+\]\s*/', ' ', (string)$poi['item_description']));
                    }
                    if (!empty($poi['accessory_name'])) {
                        $poi['accessory_name'] = trim(preg_replace('/\s*\[[A-Za-z0-9_-]+\]\s*/', ' ', (string)$poi['accessory_name']));
                    }
                    if (!empty($poi['description'])) {
                        $poi['description'] = trim(preg_replace('/\s*\[[A-Za-z0-9_-]+\]\s*/', ' ', (string)$poi['description']));
                    }
                }
                $po['items'] = $items;
            } catch (Exception $ie) {
                $po['items'] = [];
            }

            try {
                $pStmt = $pdo->prepare("SELECT * FROM purchase_payments WHERE purchase_order_id = ? ORDER BY id DESC");
                $pStmt->execute([$po['id']]);
                $po['payments'] = $pStmt->fetchAll();
            } catch (Exception $pe) {
                $po['payments'] = [];
            }

            try {
                $rStmt = $pdo->prepare("SELECT * FROM purchase_receipts WHERE purchase_order_id = ? ORDER BY id DESC");
                $rStmt->execute([$po['id']]);
                $po['receipts'] = $rStmt->fetchAll();
            } catch (Exception $re) {
                $po['receipts'] = [];
            }

            $this->enrichPaymentStatus($po);
            $po['terms'] = $this->fetchPOTerms($pdo, (int)$po['id']);

            Response::success($po);
        } catch (Exception $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function cancel(int $poId): void {
        $data = json_decode(file_get_contents('php://input'), true) ?? [];
        $reason = trim((string)($data['reason'] ?? $data['cancellation_reason'] ?? ''));

        if (empty($reason)) {
            Response::error("A cancellation reason is required to cancel this purchase order.", 422);
            return;
        }

        try {
            $pdo = Database::getConnection();
            $this->ensureCancelColumns($pdo);

            $pdo->beginTransaction();

            $stmt = $pdo->prepare("SELECT * FROM purchase_orders WHERE id = ? FOR UPDATE");
            $stmt->execute([$poId]);
            $po = $stmt->fetch();

            if (!$po) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                Response::error("Purchase Order not found", 404);
                return;
            }

            $currentStatus = strtolower(trim((string)($po['status'] ?? '')));
            if ($currentStatus === 'cancelled') {
                if ($pdo->inTransaction()) $pdo->commit();
                Response::success($po, "Purchase Order is already cancelled");
                return;
            }

            // Downstream transaction checks: receipts, payments, returns
            $rStmt = $pdo->prepare("SELECT COUNT(*) FROM purchase_receipts WHERE purchase_order_id = ?");
            $rStmt->execute([$poId]);
            $receiptCount = (int)$rStmt->fetchColumn();

            $pStmt = $pdo->prepare("SELECT COUNT(*) FROM purchase_payments WHERE purchase_order_id = ?");
            $pStmt->execute([$poId]);
            $paymentCount = (int)$pStmt->fetchColumn();

            $retStmt = $pdo->prepare("SELECT COUNT(*) FROM purchase_returns WHERE purchase_order_id = ?");
            $retStmt->execute([$poId]);
            $returnCount = (int)$retStmt->fetchColumn();

            if ($receiptCount > 0 || $paymentCount > 0 || $returnCount > 0) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                $details = [];
                if ($receiptCount > 0) $details[] = "{$receiptCount} material receipt(s)";
                if ($paymentCount > 0) $details[] = "{$paymentCount} supplier payment(s)";
                if ($returnCount > 0) $details[] = "{$returnCount} return(s)";
                $detailStr = implode(', ', $details);
                Response::error("Cannot cancel PO {$po['po_number']}: downstream records exist ({$detailStr}). Active transactions must be reversed first before cancelling.", 422);
                return;
            }

            $user = $this->getCurrentUser();
            $userName = $user['name'] ?: 'Staff';
            $now = date('Y-m-d H:i:s');

            $uStmt = $pdo->prepare("
                UPDATE purchase_orders 
                SET status = 'Cancelled',
                    cancellation_reason = ?,
                    cancelled_at = ?,
                    cancelled_by = ?
                WHERE id = ?
            ");
            $uStmt->execute([$reason, $now, $userName, $poId]);

            if ($pdo->inTransaction()) {
                $pdo->commit();
            }

            AuditLogger::log('PurchaseOrders', 'CANCEL', $poId, [
                'old_status' => $po['status']
            ], [
                'status' => 'Cancelled',
                'cancellation_reason' => $reason,
                'cancelled_at' => $now,
                'cancelled_by' => $userName
            ]);

            $po['status'] = 'Cancelled';
            $po['cancellation_reason'] = $reason;
            $po['cancelled_at'] = $now;
            $po['cancelled_by'] = $userName;

            Response::success($po, "Purchase Order {$po['po_number']} cancelled successfully");
        } catch (Exception $e) {
            if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
            Response::error($e->getMessage(), 500);
        }
    }

    public function reissue(int $poId): void {
        try {
            $pdo = Database::getConnection();
            $this->ensureCancelColumns($pdo);

            $pdo->beginTransaction();

            $stmt = $pdo->prepare("SELECT * FROM purchase_orders WHERE id = ? FOR UPDATE");
            $stmt->execute([$poId]);
            $po = $stmt->fetch();

            if (!$po) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                Response::error("Purchase Order not found", 404);
                return;
            }

            $currentStatus = strtolower(trim((string)($po['status'] ?? '')));
            if ($currentStatus === 'ordered') {
                if ($pdo->inTransaction()) $pdo->commit();
                Response::success($po, "Purchase Order is already Ordered");
                return;
            }

            if ($currentStatus !== 'cancelled') {
                if ($pdo->inTransaction()) $pdo->rollBack();
                Response::error("Only Cancelled purchase orders can be reissued. Current status is {$po['status']}.", 422);
                return;
            }

            // Verify items exist
            $iStmt = $pdo->prepare("SELECT COUNT(*) FROM purchase_order_items WHERE purchase_order_id = ? AND deleted_at IS NULL");
            $iStmt->execute([$poId]);
            $itemCount = (int)$iStmt->fetchColumn();
            if ($itemCount === 0) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                Response::error("Cannot reissue Purchase Order without line items. Please edit the PO to add materials first.", 422);
                return;
            }

            $user = $this->getCurrentUser();
            $userName = $user['name'] ?: 'Staff';
            $now = date('Y-m-d H:i:s');

            // Default payment due date 15 days if empty
            $dueDate = $po['payment_due_date'] ?? null;
            if (empty($dueDate) || $dueDate === '0000-00-00') {
                $dueDate = date('Y-m-d', strtotime(date('Y-m-d') . ' +15 days'));
            }

            $uStmt = $pdo->prepare("
                UPDATE purchase_orders 
                SET status = 'Ordered',
                    ordered_at = ?,
                    payment_due_date = ?,
                    reissued_at = ?,
                    reissued_by = ?
                WHERE id = ?
            ");
            $uStmt->execute([$now, $dueDate, $now, $userName, $poId]);

            // Ensure linked production order items are at least at Stage 02: PO
            if (!empty($po['production_order_id'])) {
                try {
                    $pOrdId = (int)$po['production_order_id'];
                    $stgStmt = $pdo->query("SELECT id FROM production_stages WHERE code = 'PO' OR name LIKE '%Purchase Order%' ORDER BY sequence_order ASC LIMIT 1");
                    $poStageId = $stgStmt ? $stgStmt->fetchColumn() : null;
                    if ($poStageId) {
                        $updatePoi = $pdo->prepare("UPDATE production_order_items SET current_stage_id = ? WHERE production_order_id = ? AND (current_stage_id = 1 OR current_stage_id IN (SELECT id FROM production_stages WHERE sequence_order < 2))");
                        $updatePoi->execute([$poStageId, $pOrdId]);
                    }
                } catch (\Throwable $exIgnore) {}
            }

            if ($pdo->inTransaction()) {
                $pdo->commit();
            }

            AuditLogger::log('PurchaseOrders', 'REISSUE', $poId, [
                'old_status' => 'Cancelled'
            ], [
                'status' => 'Ordered',
                'reissued_at' => $now,
                'reissued_by' => $userName
            ]);

            $po['status'] = 'Ordered';
            $po['ordered_at'] = $now;
            $po['payment_due_date'] = $dueDate;
            $po['reissued_at'] = $now;
            $po['reissued_by'] = $userName;

            Response::success($po, "Purchase Order {$po['po_number']} reissued successfully as Ordered");
        } catch (Exception $e) {
            if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
            Response::error($e->getMessage(), 500);
        }
    }

    private function getCurrentUser(): array {
        $user = ['id' => null, 'name' => 'System User', 'role' => ''];
        try {
            $authHeader = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
            if (empty($authHeader) && function_exists('getallheaders')) {
                $allHeaders = getallheaders();
                $authHeader = $allHeaders['Authorization'] ?? $allHeaders['authorization'] ?? '';
            }
            if (!empty($authHeader) && preg_match('/Bearer\s+(.*)$/i', $authHeader, $m)) {
                $token = trim($m[1]);
                $decoded = json_decode(base64_decode($token), true);
                if (is_array($decoded)) {
                    if (!empty($decoded['name'])) $user['name'] = $decoded['name'];
                    elseif (!empty($decoded['username'])) $user['name'] = $decoded['username'];
                    elseif (!empty($decoded['email'])) $user['name'] = $decoded['email'];
                    if (!empty($decoded['id'])) $user['id'] = (int)$decoded['id'];
                }
            }
        } catch (\Throwable $e) {}
        return $user;
    }

    private function ensureCancelColumns(PDO $pdo): void {
        static $checked = false;
        if ($checked) return;
        try { $pdo->exec("ALTER TABLE purchase_orders ADD COLUMN cancellation_reason TEXT NULL"); } catch (Exception $e) {}
        try { $pdo->exec("ALTER TABLE purchase_orders ADD COLUMN cancelled_at DATETIME NULL"); } catch (Exception $e) {}
        try { $pdo->exec("ALTER TABLE purchase_orders ADD COLUMN cancelled_by VARCHAR(150) NULL"); } catch (Exception $e) {}
        try { $pdo->exec("ALTER TABLE purchase_orders ADD COLUMN reissued_at DATETIME NULL"); } catch (Exception $e) {}
        try { $pdo->exec("ALTER TABLE purchase_orders ADD COLUMN reissued_by VARCHAR(150) NULL"); } catch (Exception $e) {}
        $checked = true;
    }

    public function updateStatus(int $poId): void {
        $data = json_decode(file_get_contents('php://input'), true) ?? [];
        $status = trim((string)($data['status'] ?? ''));
        $statusLower = strtolower($status);

        if ($statusLower === 'cancelled') {
            $this->cancel($poId);
            return;
        }

        if ($statusLower !== 'draft' && $statusLower !== 'ordered') {
            Response::error("Invalid status. Allowed statuses are 'Draft', 'Ordered', and 'Cancelled'", 422);
            return;
        }

        $canonicalStatus = ($statusLower === 'draft') ? 'Draft' : 'Ordered';

        try {
            $pdo = Database::getConnection();

            // Authorization check
            $authHeader = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
            if (empty($authHeader) && function_exists('getallheaders')) {
                $allHeaders = getallheaders();
                $authHeader = $allHeaders['Authorization'] ?? $allHeaders['authorization'] ?? '';
            }

            if (!empty($authHeader) && preg_match('/Bearer\s+(.*)$/i', $authHeader, $m)) {
                $token = trim($m[1]);
                $decoded = json_decode(base64_decode($token), true);
                if (is_array($decoded) && !empty($decoded['id'])) {
                    $uStmt = $pdo->prepare("SELECT r.name FROM users u JOIN roles r ON u.role_id = r.id WHERE u.id = ? AND u.status = 'active'");
                    $uStmt->execute([(int)$decoded['id']]);
                    $roleName = strtoupper((string)($uStmt->fetchColumn() ?: ''));
                    $allowedRoles = ['ADMIN', 'MANAGER', 'PURCHASE', 'PURCHASE_MGR', 'SYSTEM ADMINISTRATOR', 'OPERATIONS MANAGER', 'PURCHASE OFFICER'];
                    if ($roleName && !in_array($roleName, $allowedRoles, true)) {
                        Response::error("You do not have permission to approve Purchase Orders", 403);
                        return;
                    }
                }
            }

            $pdo->beginTransaction();

            $stmt = $pdo->prepare("SELECT id, status, po_number, ordered_at, payment_due_date, production_order_id FROM purchase_orders WHERE id = ? FOR UPDATE");
            $stmt->execute([$poId]);
            $po = $stmt->fetch();

            if (!$po) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                Response::error("Purchase Order not found", 404);
                return;
            }

            $currentStatus = strtolower(trim((string)($po['status'] ?? '')));
            if ($canonicalStatus === 'Ordered' && $currentStatus === 'ordered') {
                if ($pdo->inTransaction()) $pdo->commit();
                Response::success(['id' => $poId, 'status' => 'Ordered', 'payment_due_date' => $po['payment_due_date']], "Purchase Order is already Ordered");
                return;
            }

            if ($canonicalStatus === 'Ordered' && $currentStatus !== 'draft') {
                if ($pdo->inTransaction()) $pdo->rollBack();
                Response::error("Only Draft purchase orders can be approved and issued", 422);
                return;
            }

            $orderedAt = null;
            $dueDate = null;

            if ($canonicalStatus === 'Ordered') {
                $now = date('Y-m-d H:i:s');
                $orderedAt = !empty($po['ordered_at']) ? $po['ordered_at'] : $now;
                
                // Calculate default payment due date as 15 calendar days after ordered date
                $dueDate = $po['payment_due_date'] ?? null;
                if (empty($dueDate) || $dueDate === '0000-00-00') {
                    $orderedDate = date('Y-m-d', strtotime($orderedAt));
                    $dueDate = date('Y-m-d', strtotime($orderedDate . ' +15 days'));
                }

                $uStmt = $pdo->prepare("UPDATE purchase_orders SET status = ?, ordered_at = ?, payment_due_date = ? WHERE id = ?");
                $uStmt->execute([$canonicalStatus, $orderedAt, $dueDate, $poId]);

                // Ensure linked production order items are at least at Stage 02: PO
                if (!empty($po['production_order_id'])) {
                    try {
                        $pOrdId = (int)$po['production_order_id'];
                        $stgStmt = $pdo->query("SELECT id FROM production_stages WHERE code = 'PO' OR name LIKE '%Purchase Order%' ORDER BY sequence_order ASC LIMIT 1");
                        $poStageId = $stgStmt ? $stgStmt->fetchColumn() : null;
                        if ($poStageId) {
                            $updatePoi = $pdo->prepare("UPDATE production_order_items SET current_stage_id = ? WHERE production_order_id = ? AND (current_stage_id = 1 OR current_stage_id IN (SELECT id FROM production_stages WHERE sequence_order < 2))");
                            $updatePoi->execute([$poStageId, $pOrdId]);
                        }
                    } catch (\Throwable $exIgnore) {}
                }
            } else {
                $uStmt = $pdo->prepare("UPDATE purchase_orders SET status = ? WHERE id = ?");
                $uStmt->execute([$canonicalStatus, $poId]);
            }

            if ($pdo->inTransaction()) {
                $pdo->commit();
            }

            AuditLogger::log('PurchaseOrders', 'UPDATE_STATUS', $poId, ['old_status' => $po['status']], ['status' => $canonicalStatus]);
            Response::success([
                'id' => $poId,
                'status' => $canonicalStatus,
                'ordered_at' => $canonicalStatus === 'Ordered' ? $orderedAt : null,
                'payment_due_date' => $canonicalStatus === 'Ordered' ? $dueDate : null
            ], "Purchase Order status updated to {$canonicalStatus}");
        } catch (Exception $e) {
            if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
            Response::error($e->getMessage(), 500);
        }
    }

    private function ensurePOTermsTable(PDO $pdo): void {
        if ($pdo->inTransaction()) {
            return; // DDL causes an implicit COMMIT in MySQL. Never execute inside an active transaction.
        }
        try {
            $pdo->exec("
                CREATE TABLE IF NOT EXISTS purchase_order_terms (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    purchase_order_id INT NOT NULL,
                    term_key VARCHAR(50) NOT NULL,
                    title VARCHAR(150) NOT NULL,
                    content TEXT NOT NULL,
                    display_order INT NOT NULL DEFAULT 0,
                    is_active TINYINT(1) NOT NULL DEFAULT 1,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    INDEX idx_pot_po_id (purchase_order_id),
                    CONSTRAINT fk_po_terms_po FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(id) ON DELETE CASCADE
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
            ");
        } catch (Exception $e) {}
    }

    private function fetchPOTerms(PDO $pdo, int $poId): array {
        try {
            $this->ensurePOTermsTable($pdo);
            $stmt = $pdo->prepare("SELECT * FROM purchase_order_terms WHERE purchase_order_id = :po_id ORDER BY display_order ASC, id ASC");
            $stmt->execute([':po_id' => $poId]);
            $terms = $stmt->fetchAll(PDO::FETCH_ASSOC);
            foreach ($terms as &$t) {
                $t['id'] = (int)$t['id'];
                $t['purchase_order_id'] = (int)$t['purchase_order_id'];
                $t['display_order'] = (int)$t['display_order'];
                $t['is_active'] = (int)$t['is_active'];
            }
            return $terms;
        } catch (Exception $e) {
            return [];
        }
    }

    private function savePOTerms(PDO $pdo, int $poId, array $terms): void {
        $delStmt = $pdo->prepare("DELETE FROM purchase_order_terms WHERE purchase_order_id = ?");
        $delStmt->execute([$poId]);

        if (empty($terms)) return;

        $insStmt = $pdo->prepare("
            INSERT INTO purchase_order_terms (purchase_order_id, term_key, title, content, display_order, is_active)
            VALUES (:po_id, :term_key, :title, :content, :display_order, :is_active)
        ");

        foreach ($terms as $idx => $t) {
            $title = trim((string)($t['title'] ?? ''));
            if (empty($title)) continue;
            $termKey = !empty($t['term_key']) ? trim((string)$t['term_key']) : strtolower(preg_replace('/[^a-zA-Z0-9]+/', '_', $title)) . '_' . ($idx + 1);
            $content = trim((string)($t['content'] ?? ''));
            $order = isset($t['display_order']) ? (int)$t['display_order'] : ($idx + 1);
            $active = isset($t['is_active']) ? ($t['is_active'] ? 1 : 0) : 1;

            $insStmt->execute([
                ':po_id' => $poId,
                ':term_key' => $termKey,
                ':title' => $title,
                ':content' => $content,
                ':display_order' => $order,
                ':is_active' => $active
            ]);
        }
    }

    private function normalizeName(?string $str): string {
        if ($str === null || $str === '') return '';
        $clean = preg_replace('/\s*\[[A-Za-z0-9_-]+\]\s*/', ' ', $str);
        $clean = preg_replace('/[^a-zA-Z0-9]/', '', $clean);
        return strtolower(trim((string)$clean));
    }

    private function ensureExcludedMaterialsTable(PDO $pdo): void {
        try {
            $pdo->exec("
                CREATE TABLE IF NOT EXISTS `po_excluded_materials` (
                  `id` INT AUTO_INCREMENT PRIMARY KEY,
                  `production_order_id` INT NOT NULL,
                  `purchase_order_id` INT NULL,
                  `purchase_order_number` VARCHAR(100) NULL,
                  `material_id` INT NULL,
                  `material_code` VARCHAR(50) NULL,
                  `material_name` VARCHAR(150) NOT NULL,
                  `category_name` VARCHAR(100) NULL,
                  `uom` VARCHAR(20) NOT NULL DEFAULT 'PCS',
                  `required_quantity` DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
                  `excluded_quantity` DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
                  `supplier_id` INT NULL,
                  `supplier_name` VARCHAR(150) NULL,
                  `reason` VARCHAR(255) DEFAULT 'Removed from purchase order before issuance',
                  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                  INDEX `idx_po_excl_pord` (`production_order_id`),
                  INDEX `idx_po_excl_po` (`purchase_order_id`),
                  INDEX `idx_po_excl_mat` (`material_id`)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            ");
        } catch (\Throwable $e) {
            error_log("ensureExcludedMaterialsTable failed: " . $e->getMessage());
        }
    }

    private function recordExcludedMaterials(PDO $pdo, int $productionOrderId, int $poId, string $poNumber, array $excludedMaterials, bool $ensureTable = true): void {
        try {
            // DDL can implicitly commit on MySQL.  Call it before a caller's
            // transaction when the audit table has not already been prepared.
            if ($ensureTable) $this->ensureExcludedMaterialsTable($pdo);
            $stmt = $pdo->prepare("
                INSERT INTO po_excluded_materials 
                (production_order_id, purchase_order_id, purchase_order_number, material_id, material_code, material_name, category_name, uom, required_quantity, excluded_quantity, supplier_id, supplier_name, reason)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ");
            foreach ($excludedMaterials as $ex) {
                $matId = !empty($ex['material_id']) ? (int)$ex['material_id'] : null;
                $matCode = $ex['material_code'] ?? null;
                $matName = trim((string)($ex['name'] ?? ($ex['item_description'] ?? ($ex['material_name'] ?? 'Material'))));
                $catName = trim((string)($ex['category'] ?? ($ex['category_name'] ?? 'General')));
                $uom = trim((string)($ex['uom'] ?? 'PCS'));
                $reqQty = (float)($ex['total_required_qty'] ?? ($ex['required_quantity'] ?? ($ex['quantity'] ?? 0)));
                $exQty = (float)($ex['quantity'] ?? ($ex['total_required_qty'] ?? 0));
                $supId = !empty($ex['preferred_supplier_id']) ? (int)$ex['preferred_supplier_id'] : (!empty($ex['supplier_id']) ? (int)$ex['supplier_id'] : null);
                $supName = $ex['preferred_supplier_name'] ?? ($ex['supplier_name'] ?? null);
                $reason = $ex['reason'] ?? 'Removed from purchase order before issuance';

                if (!empty($matName)) {
                    $stmt->execute([
                        $productionOrderId,
                        $poId,
                        $poNumber,
                        $matId,
                        $matCode,
                        $matName,
                        $catName,
                        $uom,
                        $reqQty,
                        $exQty,
                        $supId,
                        $supName,
                        $reason
                    ]);
                }
            }
        } catch (\Throwable $e) {
            error_log("Failed to record excluded materials: " . $e->getMessage());
        }
    }

    public function recordExclusion(): void {
        try {
            $pdo = Database::getConnection();
            $this->ensureExcludedMaterialsTable($pdo);
            $data = json_decode(file_get_contents('php://input'), true) ?? [];

            $productionOrderId = (int)($data['production_order_id'] ?? 0);
            if ($productionOrderId <= 0) {
                Response::error("Production order ID is required", 400);
                return;
            }

            $poId = !empty($data['purchase_order_id']) ? (int)$data['purchase_order_id'] : 0;
            $poNumber = $data['purchase_order_number'] ?? '';
            $materials = !empty($data['materials']) && is_array($data['materials']) ? $data['materials'] : [$data];

            $this->recordExcludedMaterials($pdo, $productionOrderId, $poId, $poNumber, $materials);

            Response::success(['recorded' => true], "Material exclusion recorded successfully");
        } catch (Exception $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    /** Remove a single draft PO line without deleting its purchase/audit history. */
    public function removeItem(int $poId, int $itemId): void {
        try {
            $pdo = Database::getConnection();
            $this->ensurePOItemLifecycle($pdo);
            $this->ensureExcludedMaterialsTable($pdo);
            $pdo->beginTransaction();
            $poStmt = $pdo->prepare("SELECT * FROM purchase_orders WHERE id = ? FOR UPDATE");
            $poStmt->execute([$poId]);
            $po = $poStmt->fetch();
            if (!$po) throw new Exception('Purchase Order not found.');
            if (!in_array(strtolower((string)$po['status']), ['draft', 'cancelled', 'ordered'], true)) {
                throw new Exception('Only Draft, Ordered, or Cancelled PO items can be removed.');
            }
            $itemStmt = $pdo->prepare("SELECT * FROM purchase_order_items WHERE id = ? AND purchase_order_id = ? AND deleted_at IS NULL FOR UPDATE");
            $itemStmt->execute([$itemId, $poId]);
            $item = $itemStmt->fetch();
            if (!$item) throw new Exception('Active PO item not found.');
            $countStmt = $pdo->prepare("SELECT COUNT(*) FROM purchase_order_items WHERE purchase_order_id = ? AND deleted_at IS NULL");
            $countStmt->execute([$poId]);
            $activeCount = (int)$countStmt->fetchColumn();
            if ($activeCount <= 1) throw new Exception('A Purchase Order must retain at least one item.');

            $desc = ($item['item_description'] ?? '') ?: (($item['accessory_name'] ?? '') ?: ($item['description'] ?? 'Material'));
            if (!empty($po['production_order_id'])) {
                $this->recordExcludedMaterials($pdo, (int)$po['production_order_id'], $poId, $po['po_number'], [[
                    'material_id' => $item['material_id'] ?? null, 'material_name' => $desc,
                    'uom' => $item['uom'] ?? 'PCS', 'quantity' => (float)$item['quantity'],
                    'reason' => 'Removed from draft PO before issuance'
                ]], false);
            }
            $pdo->prepare("UPDATE purchase_order_items SET deleted_at = NOW(), removal_reason = 'Removed from draft PO before issuance' WHERE id = ?")->execute([$itemId]);
            $totals = $pdo->prepare("SELECT COALESCE(SUM(taxable_amount),0), COALESCE(SUM(tax_amount),0), COALESCE(SUM(net_amount),0) FROM purchase_order_items WHERE purchase_order_id = ? AND deleted_at IS NULL");
            $totals->execute([$poId]); $sum = $totals->fetch(PDO::FETCH_NUM);
            $pdo->prepare("UPDATE purchase_orders SET subtotal = ?, tax_amount = ?, net_amount = ?, balance_amount = ? WHERE id = ?")
                ->execute([(float)$sum[0], (float)$sum[1], (float)$sum[2], (float)$sum[2] - (float)($po['paid_amount'] ?? 0), $poId]);
            $pdo->commit();
            Response::success(['purchase_order_id' => $poId, 'removed_item_id' => $itemId, 'item_count' => $activeCount - 1], 'PO item removed and returned to unordered materials.');
        } catch (Exception $e) { if (isset($pdo) && $pdo->inTransaction()) $pdo->rollBack(); Response::error($e->getMessage(), 422); }
    }

    public function unorderedItems(int $productionOrderId): void {
        try {
            $pdo = Database::getConnection();
            $this->ensureExcludedMaterialsTable($pdo);
            $this->ensurePOItemLifecycle($pdo);

            $poStmt = $pdo->prepare("SELECT id, order_number, title FROM production_orders WHERE id = ? AND deleted_at IS NULL");
            $poStmt->execute([$productionOrderId]);
            $prodOrder = $poStmt->fetch();
            if (!$prodOrder) {
                Response::error("Production order not found", 404);
                return;
            }

            // Get material requirements using ProductionController
            $prodController = new ProductionController();
            $reqData = $prodController->calculateMaterialRequirements($productionOrderId, $pdo);
            $totalMaterials = $reqData['total_materials'] ?? [];

            // Fetch active non-cancelled POs for this order
            $orderNo = $prodOrder['order_number'];
            $activePoStmt = $pdo->prepare("
                SELECT id, po_number, status, supplier_id, category_id, remarks
                FROM purchase_orders
                WHERE deleted_at IS NULL 
                  AND LOWER(status) IN ('ordered', 'partially received', 'received')
                  AND (production_order_id = ? OR remarks LIKE ? OR remarks LIKE ?)
            ");
            $activePoStmt->execute([$productionOrderId, "%{$orderNo}%", "%ORD-{$productionOrderId}%"]);
            $activePOs = $activePoStmt->fetchAll();

            $poIds = array_column($activePOs, 'id');
            $poItems = [];
            if (!empty($poIds)) {
                $inPlaceholders = implode(',', array_fill(0, count($poIds), '?'));
                $poiStmt = $pdo->prepare("
                    SELECT * FROM purchase_order_items
                    WHERE purchase_order_id IN ($inPlaceholders) AND deleted_at IS NULL
                ");
                $poiStmt->execute($poIds);
                $poItems = $poiStmt->fetchAll();
                foreach ($poItems as &$poi) {
                    if (!empty($poi['dynamic_data'])) {
                        $dyn = json_decode($poi['dynamic_data'], true);
                        if (is_array($dyn)) {
                            foreach ($dyn as $k => $v) {
                                if (!array_key_exists($k, $poi) || $poi[$k] === null || $poi[$k] === '') {
                                    $poi[$k] = $v;
                                }
                            }
                        }
                    }
                }
                unset($poi);
            }

            // Fetch exclusion records
            $exclStmt = $pdo->prepare("
                SELECT * FROM po_excluded_materials
                WHERE production_order_id = ?
                ORDER BY id DESC
            ");
            $exclStmt->execute([$productionOrderId]);
            $exclusionRecords = $exclStmt->fetchAll();

            $unorderedList = [];

            foreach ($totalMaterials as $m) {
                $reqQty = (float)($m['total_required_qty'] ?? 0);
                $matId = !empty($m['material_id']) ? (int)$m['material_id'] : null;
                $matName = trim((string)($m['name'] ?? ''));
                $matNameNorm = $this->normalizeName($matName);

                $orderedQty = 0.0;
                $matchingPoNumbers = [];

                foreach ($poItems as $poi) {
                    $poiMatId = !empty($poi['material_id']) ? (int)$poi['material_id'] : null;
                    $poiName = ($poi['item_description'] ?? '') ?: (($poi['accessory_name'] ?? '') ?: (($poi['description'] ?? '') ?: ''));
                    $poiNameNorm = $this->normalizeName($poiName);

                    $isMatch = false;
                    if ($matId && $poiMatId) {
                        $isMatch = ($matId === $poiMatId);
                    } else {
                        $isMatch = (!empty($matNameNorm) && $matNameNorm === $poiNameNorm);
                    }

                    if ($isMatch) {
                        // Check specification match if present
                        if (!empty($m['size']) && !empty($poi['size']) && strtolower(trim((string)$m['size'])) !== strtolower(trim((string)$poi['size']))) {
                            $isMatch = false;
                        }
                    }

                    if ($isMatch) {
                        $orderedQty += (float)($poi['quantity'] ?? 0);
                        foreach ($activePOs as $apo) {
                            if ((int)$apo['id'] === (int)$poi['purchase_order_id'] && !in_array($apo['po_number'], $matchingPoNumbers)) {
                                $matchingPoNumbers[] = $apo['po_number'];
                            }
                        }
                    }
                }

                $remainingUnordered = max(0.0, round($reqQty - $orderedQty, 3));

                // Check if explicitly recorded as excluded
                $excludedInfo = null;
                foreach ($exclusionRecords as $er) {
                    $erMatId = !empty($er['material_id']) ? (int)$er['material_id'] : null;
                    $erNameNorm = $this->normalizeName($er['material_name'] ?? '');
                    if (($matId && $erMatId && $matId === $erMatId) || (!empty($matNameNorm) && $matNameNorm === $erNameNorm)) {
                        $excludedInfo = $er;
                        break;
                    }
                }

                $status = 'Unordered';
                if ($remainingUnordered <= 0.001) {
                    $status = 'Fully Ordered';
                } elseif ($orderedQty > 0.001) {
                    $status = 'Partially Ordered';
                }

                $unorderedList[] = [
                    'id' => $matId ? "mat_{$matId}" : "name_" . md5($matName . ($m['category'] ?? '')),
                    'production_order_id' => $productionOrderId,
                    'production_order_number' => $prodOrder['order_number'],
                    'production_order_title' => $prodOrder['title'],
                    'material_id' => $matId,
                    'material_code' => $m['material_code'] ?? null,
                    'material_name' => $matName,
                    'category_name' => $m['category'] ?? 'General',
                    'category_id' => $m['category_id'] ?? null,
                    'required_quantity' => $reqQty,
                    'uom' => $m['uom'] ?? 'PCS',
                    'supplier_id' => $m['preferred_supplier_id'] ?? null,
                    'supplier_name' => $m['preferred_supplier_name'] ?? null,
                    'supplier_code' => $m['preferred_supplier_code'] ?? null,
                    'previously_ordered_quantity' => round($orderedQty, 3),
                    'remaining_unordered_quantity' => $remainingUnordered,
                    'unit_cost' => (float)($m['unit_cost'] ?? 0),
                    'size' => $m['size'] ?? null,
                    'model' => $m['model'] ?? null,
                    'length' => $m['length'] ?? null,
                    'thickness' => $m['thickness'] ?? null,
                    'status' => $status,
                    'po_numbers' => $matchingPoNumbers,
                    'excluded_from_po_number' => $excludedInfo['purchase_order_number'] ?? null,
                    'excluded_reason' => $excludedInfo['reason'] ?? null,
                    'excluded_at' => $excludedInfo['created_at'] ?? null,
                ];
            }

            $onlyPending = !empty($_GET['only_pending']) || !empty($_GET['pending_only']);
            if ($onlyPending) {
                $unorderedList = array_values(array_filter($unorderedList, function($item) {
                    return (float)($item['remaining_unordered_quantity'] ?? 0) > 0.001;
                }));
            }

            Response::success($unorderedList);
        } catch (Exception $e) {
            Response::error($e->getMessage(), 500);
        }
    }

    public function allUnorderedItems(): void {
        try {
            $pdo = Database::getConnection();
            $this->ensureExcludedMaterialsTable($pdo);
            $this->ensurePOItemLifecycle($pdo);

            $pOrdId = !empty($_GET['production_order_id']) ? (int)$_GET['production_order_id'] : 0;
            if ($pOrdId > 0) {
                $this->unorderedItems($pOrdId);
                return;
            }

            // Get active production orders (not completed)
            $ordersStmt = $pdo->query("
                SELECT id FROM production_orders 
                WHERE deleted_at IS NULL AND (status IS NULL OR LOWER(status) != 'completed')
                ORDER BY id DESC LIMIT 50
            ");
            $orderIds = $ordersStmt->fetchAll(PDO::FETCH_COLUMN);

            $prodController = new ProductionController();
            $allUnordered = [];

            foreach ($orderIds as $ordId) {
                try {
                    $poStmt = $pdo->prepare("SELECT id, order_number, title FROM production_orders WHERE id = ?");
                    $poStmt->execute([(int)$ordId]);
                    $prodOrder = $poStmt->fetch();
                    if (!$prodOrder) continue;

                    $reqData = $prodController->calculateMaterialRequirements((int)$ordId, $pdo);
                    $totalMaterials = $reqData['total_materials'] ?? [];

                    $orderNo = $prodOrder['order_number'];
                    $activePoStmt = $pdo->prepare("
                        SELECT id, po_number, status, supplier_id, category_id, remarks
                        FROM purchase_orders
                        WHERE deleted_at IS NULL AND LOWER(status) IN ('ordered', 'partially received', 'received')
                          AND (production_order_id = ? OR remarks LIKE ? OR remarks LIKE ?)
                    ");
                    $activePoStmt->execute([(int)$ordId, "%{$orderNo}%", "%ORD-{$ordId}%"]);
                    $activePOs = $activePoStmt->fetchAll();

                    $poIds = array_column($activePOs, 'id');
                    $poItems = [];
                    if (!empty($poIds)) {
                        $inPlaceholders = implode(',', array_fill(0, count($poIds), '?'));
                        $poiStmt = $pdo->prepare("
                            SELECT * FROM purchase_order_items
                            WHERE purchase_order_id IN ($inPlaceholders) AND deleted_at IS NULL
                        ");
                        $poiStmt->execute($poIds);
                        $poItems = $poiStmt->fetchAll();
                        foreach ($poItems as &$poi) {
                            if (!empty($poi['dynamic_data'])) {
                                $dyn = json_decode($poi['dynamic_data'], true);
                                if (is_array($dyn)) {
                                    foreach ($dyn as $k => $v) {
                                        if (!array_key_exists($k, $poi) || $poi[$k] === null || $poi[$k] === '') {
                                            $poi[$k] = $v;
                                        }
                                    }
                                }
                            }
                        }
                        unset($poi);
                    }

                    foreach ($totalMaterials as $m) {
                        $reqQty = (float)($m['total_required_qty'] ?? 0);
                        $matId = !empty($m['material_id']) ? (int)$m['material_id'] : null;
                        $matName = trim((string)($m['name'] ?? ''));
                        $matNameNorm = $this->normalizeName($matName);

                        $orderedQty = 0.0;
                        $matchingPoNumbers = [];

                        foreach ($poItems as $poi) {
                            $poiMatId = !empty($poi['material_id']) ? (int)$poi['material_id'] : null;
                            $poiName = ($poi['item_description'] ?? '') ?: (($poi['accessory_name'] ?? '') ?: (($poi['description'] ?? '') ?: ''));
                            $poiNameNorm = $this->normalizeName($poiName);

                            $isMatch = ($matId && $poiMatId) ? ($matId === $poiMatId) : (!empty($matNameNorm) && $matNameNorm === $poiNameNorm);
                            if ($isMatch) {
                                $orderedQty += (float)($poi['quantity'] ?? 0);
                                foreach ($activePOs as $apo) {
                                    if ((int)$apo['id'] === (int)$poi['purchase_order_id'] && !in_array($apo['po_number'], $matchingPoNumbers)) {
                                        $matchingPoNumbers[] = $apo['po_number'];
                                    }
                                }
                            }
                        }

                        $remainingUnordered = max(0.0, round($reqQty - $orderedQty, 3));
                        if ($remainingUnordered > 0.001) {
                            $allUnordered[] = [
                                'id' => $matId ? "mat_{$matId}_{$ordId}" : "name_" . md5($matName . $ordId),
                                'production_order_id' => (int)$ordId,
                                'production_order_number' => $prodOrder['order_number'],
                                'production_order_title' => $prodOrder['title'],
                                'material_id' => $matId,
                                'material_code' => $m['material_code'] ?? null,
                                'material_name' => $matName,
                                'category_name' => $m['category'] ?? 'General',
                                'required_quantity' => $reqQty,
                                'uom' => $m['uom'] ?? 'PCS',
                                'supplier_id' => $m['preferred_supplier_id'] ?? null,
                                'supplier_name' => $m['preferred_supplier_name'] ?? null,
                                'previously_ordered_quantity' => round($orderedQty, 3),
                                'remaining_unordered_quantity' => $remainingUnordered,
                                'unit_cost' => (float)($m['unit_cost'] ?? 0),
                                'size' => $m['size'] ?? null,
                                'model' => $m['model'] ?? null,
                                'status' => ($orderedQty > 0.001) ? 'Partially Ordered' : 'Unordered',
                                'po_numbers' => $matchingPoNumbers,
                            ];
                        }
                    }
                } catch (\Throwable $skipEx) {
                    continue;
                }
            }

            Response::success($allUnordered);
        } catch (Exception $e) {
            Response::error($e->getMessage(), 500);
        }
    }
}

