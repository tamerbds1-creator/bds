// قراءة وكتابة ملفات Excel (SheetJS)
(function () {
  const FAMILY = /^(AVS|CHUSR|CIVUS|DIVUS|P2S|P3S|WVSS)/i;

  function toNum(v) {
    if (typeof v === 'number' && isFinite(v)) return v;
    if (typeof v !== 'string') return null;
    const s = v.replace(/,/g, '').trim();
    return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
  }

  function firstSheetRows(arrayBuffer) {
    const wb = XLSX.read(arrayBuffer, { type: 'array' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    if (!ws) return [];
    return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
  }

  // شيت التحضير: في كل صف أول خلية بتبدأ باسم عائلة كابل = الصنف،
  // وأول رقم بعدها في نفس الصف = الكمية المطلوبة. صفوف العناوين والفاضية بتتجاهل.
  function parsePrep(rows) {
    const out = [];
    for (const row of rows) {
      for (let i = 0; i < row.length; i++) {
        const cell = String(row[i] ?? '').trim();
        if (!FAMILY.test(cell)) continue;
        for (let j = i + 1; j < row.length; j++) {
          const n = toNum(row[j]);
          if (n !== null) { out.push({ item: cell, qty: n }); break; }
        }
        break;
      }
    }
    return out;
  }

  // شيت اللوكيشنات: الصف الأول عنوان. A = الكود، B = اللوكيشن، C = الكمية. PICK بيتجاهل.
  function parseStock(rows) {
    return rows.slice(1)
      .map(r => ({ item: String(r[0] ?? '').trim(), location: String(r[1] ?? '').trim(), qty: toNum(r[2]) }))
      .filter(r => r.item && r.location && r.qty !== null && r.qty > 0 && r.location.toUpperCase() !== 'PICK');
  }

  const STATUS = { pending: 'لم يبدأ', partial: 'جزئي', complete: 'مكتمل', over: 'زيادة', removed: 'اتشال من الشيت' };

  function exportVisit(visit, summary, log) {
    const wb = XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };

    const s = summary.map(r => ({
      'الصنف': r.item, 'المطلوب': +r.required, 'المحضّر': +r.prepared,
      'الناقص': +r.remaining, 'الزيادة': +r.over, 'الحالة': STATUS[r.status] || r.status,
    }));
    const ws1 = XLSX.utils.json_to_sheet(s);
    ws1['!cols'] = [{ wch: 18 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, ws1, 'التحضير');

    const l = [];
    for (const b of log) {
      for (const line of b.lines) {
        l.push({
          'الوقت': new Date(b.created_at),
          'النوع': b.kind === 'cancel' ? 'إلغاء' : 'أخذ',
          'الصنف': line.item, 'اللوكيشن': line.location, 'الكمية': +line.qty,
          'اتلغت؟': b.cancelled_by_batch ? 'أيوه' : '',
        });
      }
    }
    const ws2 = XLSX.utils.json_to_sheet(l.length ? l : [{ 'الوقت': 'مفيش عمليات' }], { dateNF: 'yyyy-mm-dd hh:mm' });
    ws2['!cols'] = [{ wch: 18 }, { wch: 8 }, { wch: 18 }, { wch: 12 }, { wch: 10 }, { wch: 8 }];
    XLSX.utils.book_append_sheet(wb, ws2, 'سجل العمليات');

    const safe = (visit.name + ' ' + visit.visit_date).replace(/[\\/:*?"<>|]/g, '-');
    XLSX.writeFile(wb, safe + '.xlsx');
  }

  window.Excel = { firstSheetRows, parsePrep, parseStock, exportVisit, toNum, STATUS };
})();
