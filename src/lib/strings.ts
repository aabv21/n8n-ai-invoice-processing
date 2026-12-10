// The { en, es } message tables for the team's two emails: the daily summary (render-summary.ts)
// and the error alert (error-alert.ts). English is the source; Spanish is neutral Latin American
// in a Colombian business register (usted, correct accents and ¿/¡). To add a language, see the
// README's "Team email language".
import type { ReviewReason } from './invoice.ts';

/** Each review reason in words, so the team never reads an internal code. The type forces every reason. */
export const REASON_LABELS: Record<'en' | 'es', Record<ReviewReason, string>> = {
  en: {
    unparseable_reply: 'Unreadable model reply',
    reply_truncated: 'Model reply cut off',
    model_refused: 'The model declined to read it',
    invalid_issue_date: 'Invalid issue date',
    invalid_due_date: 'Invalid due date',
    invalid_currency: 'Unsupported currency',
    missing_supplier: 'Missing supplier',
    missing_supplier_tax_id: 'Missing supplier NIT',
    missing_invoice_number: 'Missing invoice number',
    missing_issue_date: 'Missing issue date',
    missing_currency: 'Missing currency',
    missing_subtotal: 'Missing subtotal',
    missing_tax: 'Missing tax',
    missing_total: 'Missing total',
    due_before_issue: 'Due before its issue date',
    issue_date_in_future: 'Issue date in the future',
    totals_mismatch: "Subtotal plus tax doesn't match the total",
    line_items_mismatch: "Lines don't add up to the subtotal",
    line_items_incomplete: 'Line items incomplete',
    non_positive_total: 'Total is zero or negative',
    amount_out_of_range: 'Amount out of range',
    supplier_is_buyer: "Supplier NIT is Magdaport's own",
    low_confidence: 'Low reading confidence',
    too_many_pages: 'Too many pages',
    too_much_text: 'Too much text',
    ai_budget_exceeded: 'Daily AI budget reached',
    unreadable_pdf: "The PDF can't be read",
    credit_note: 'DIAN credit note: handle it by hand',
    debit_note: 'DIAN debit note: handle it by hand',
    buyer_mismatch: "Billed to another NIT, not Magdaport's",
    unreadable_zip: "The ZIP can't be opened",
    no_invoice_in_zip: 'No invoice in the ZIP',
    xml_pdf_mismatch: "The XML and its PDF don't agree",
    no_pdf_to_compare: 'No PDF to compare with the XML',
    missing_buyer_tax_id: 'Missing buyer NIT',
    cufe_conflict: 'CUFE already used by another invoice',
  },
  es: {
    unparseable_reply: 'Respuesta del modelo ilegible',
    reply_truncated: 'Respuesta del modelo incompleta',
    model_refused: 'El modelo se negó a leerla',
    invalid_issue_date: 'Fecha de emisión no válida',
    invalid_due_date: 'Fecha de vencimiento no válida',
    invalid_currency: 'Moneda no admitida',
    missing_supplier: 'Falta el proveedor',
    missing_supplier_tax_id: 'Falta el NIT del proveedor',
    missing_invoice_number: 'Falta el número de factura',
    missing_issue_date: 'Falta la fecha de emisión',
    missing_currency: 'Falta la moneda',
    missing_subtotal: 'Falta el subtotal',
    missing_tax: 'Falta el impuesto',
    missing_total: 'Falta el total',
    due_before_issue: 'Vence antes de su emisión',
    issue_date_in_future: 'Fecha de emisión futura',
    totals_mismatch: 'Subtotal más impuesto no coincide con el total',
    line_items_mismatch: 'Las líneas no suman el subtotal',
    line_items_incomplete: 'Líneas incompletas',
    non_positive_total: 'Total en cero o negativo',
    amount_out_of_range: 'Monto fuera de rango',
    supplier_is_buyer: 'El NIT del proveedor es el de Magdaport',
    low_confidence: 'Lectura poco confiable',
    too_many_pages: 'Demasiadas páginas',
    too_much_text: 'Demasiado texto',
    ai_budget_exceeded: 'Se alcanzó el presupuesto diario de IA',
    unreadable_pdf: 'PDF ilegible',
    credit_note: 'Nota crédito DIAN: tramítela a mano',
    debit_note: 'Nota débito DIAN: tramítela a mano',
    buyer_mismatch: 'Facturada a otro NIT, no al de Magdaport',
    unreadable_zip: 'El ZIP no se puede abrir',
    no_invoice_in_zip: 'El ZIP no trae factura',
    xml_pdf_mismatch: 'El XML y su PDF no coinciden',
    no_pdf_to_compare: 'No hay PDF para comparar con el XML',
    missing_buyer_tax_id: 'Falta el NIT del comprador',
    cufe_conflict: 'El CUFE ya lo usa otra factura',
  },
};

/** The label for `reason`, or the raw code for one this version doesn't know (an older row). */
export function reasonLabel(reason: string, locale: 'en' | 'es'): string {
  // eslint-disable-next-line security/detect-object-injection -- locale is typed to REASON_LABELS's own two keys, not user input
  const labels: Record<string, string> = REASON_LABELS[locale];
  // eslint-disable-next-line security/detect-object-injection -- guarded by Object.hasOwn on this module's own table
  return Object.hasOwn(labels, reason) ? (labels[reason] ?? reason) : reason;
}

/** The invoice status in words; the same words as the Gmail labels. */
export const STATUS_LABELS: Record<'en' | 'es', Record<'ok' | 'review', string>> = {
  en: { ok: 'Processed', review: 'To review' },
  es: { ok: 'Procesada', review: 'Por revisar' },
};

interface SummaryStrings {
  title: string;
  /** "{title}, {long date}: {n} {subjectArrived}, {m} {subjectReview}": lowercase nouns, unlike the section labels. */
  subjectArrived: string;
  subjectReview: string;
  arrived: string;
  ok: string;
  review: string;
  duplicates: string;
  /** The line under the counters naming the window's estimated AI cost. */
  aiCost: string;
  unfinishedOne: string;
  unfinishedMany: string;
  /** Under the unfinished list when it's capped: "{count}" is how many stuck events it leaves out. */
  unfinishedMore: string;
  unfinishedColumns: { file: string; received: string; eventId: string };
  emptyDay: string;
  /** Over the stuck-events table. */
  unfinishedHeading: string;
  totalsHeading: string;
  reviewHeading: string;
  dueHeading: string;
  /** Over the overdue list, and the line under it saying what overdue means. */
  overdueHeading: string;
  overdueNote: string;
  /** Under the review list when the query's cap leaves some out: "{count}" is how many. Says where the rest are. */
  reviewMore: string;
  /** Under the review list: "{count}" invoices that arrived over 30 days ago and are only counted. */
  reviewStale: string;
  /** The same line when no recent review row is listed, so "more" would have nothing to follow. */
  reviewStaleOnly: string;
  /** A review row's age, in Bogota calendar days; "{count}" is the number of days. */
  waitingToday: string;
  waitingOne: string;
  waitingMany: string;
  /** An overdue row's lateness, in days. */
  overdueOne: string;
  overdueMany: string;
  /** Before the long due date in an overdue row. */
  overdueDue: string;
  none: string;
  pdfLink: string;
  /** A PDF link in a row with an invoice number: "{number}" is the number, so each link has its own accessible name. */
  pdfLinkNumbered: string;
  stuckOne: string;
  stuckMany: string;
  reviewNone: string;
  footer: string;
  totalsColumns: { supplier: string; invoices: string; total: string };
  reviewColumns: { supplier: string; invoiceNumber: string; total: string };
  dueColumns: { supplier: string; invoiceNumber: string; due: string; total: string };
  /** Over the attachments intake-email recorded but didn't read. */
  unsupportedHeading: string;
  unsupportedIntro: string;
  /** Under that list when it's capped: "{count}" is how many it leaves out. */
  unsupportedMore: string;
  unsupportedColumns: { file: string; received: string };
}

export const SUMMARY_STRINGS: Record<'en' | 'es', SummaryStrings> = {
  en: {
    title: 'Magdaport invoices',
    subjectArrived: 'arrived',
    subjectReview: 'waiting for review',
    arrived: 'Arrived',
    ok: 'Processed',
    review: 'Waiting for review',
    duplicates: 'Duplicates',
    aiCost: 'Estimated AI cost',
    unfinishedOne: '1 invoice did not finish processing. Open n8n\'s failed executions, fix the cause, and retry them.',
    unfinishedMany: '{count} invoices did not finish processing. Open n8n\'s failed executions, fix the cause, and retry them.',
    unfinishedMore: '{count} more not shown.',
    unfinishedColumns: { file: 'File', received: 'Received (Bogota)', eventId: 'Event ID' },
    emptyDay: 'No invoices arrived in the last 24 hours.',
    unfinishedHeading: 'Stuck invoices',
    totalsHeading: 'Totals by supplier',
    reviewHeading: 'Invoices to review',
    dueHeading: 'Due in the next 7 days',
    overdueHeading: 'Overdue',
    overdueNote: "Invoices whose due date passed in the last 30 days. Payments aren't recorded here, so some may already be paid.",
    reviewMore: 'Another {count} are waiting; filter the Invoices tab by status review to see them all.',
    reviewStale: '{count} more have waited over 30 days and are not listed.',
    reviewStaleOnly: '{count} have waited over 30 days and are not listed.',
    waitingToday: 'Arrived today',
    waitingOne: 'Waiting 1 day',
    waitingMany: 'Waiting {count} days',
    overdueOne: '1 day overdue',
    overdueMany: '{count} days overdue',
    overdueDue: 'Due',
    none: 'None.',
    pdfLink: 'PDF',
    pdfLinkNumbered: 'PDF, No. {number}',
    stuckOne: 'stuck',
    stuckMany: 'stuck',
    reviewNone: 'Nothing needs review.',
    footer: 'Counts and totals cover the 24 hours before this report; the review and overdue lists include older invoices.',
    totalsColumns: { supplier: 'Supplier', invoices: 'Invoices', total: 'Total' },
    reviewColumns: { supplier: 'Supplier', invoiceNumber: 'Invoice number', total: 'Total' },
    dueColumns: { supplier: 'Supplier', invoiceNumber: 'Invoice number', due: 'Due', total: 'Total' },
    unsupportedHeading: 'Attachments not read',
    unsupportedIntro: 'Neither a PDF nor a ZIP, so the pipeline did not read them. Check that none is an invoice.',
    unsupportedMore: '{count} more not shown.',
    unsupportedColumns: { file: 'File', received: 'Received (Bogota)' },
  },
  es: {
    title: 'Facturas Magdaport',
    subjectArrived: 'recibidas',
    subjectReview: 'esperando revisión',
    arrived: 'Recibidas',
    ok: 'Procesadas',
    review: 'Esperando revisión',
    duplicates: 'Duplicadas',
    aiCost: 'Costo estimado de IA',
    unfinishedOne: 'Una factura no terminó de procesarse. Abra las ejecuciones fallidas en n8n, corrija la causa y reinténtelas.',
    unfinishedMany: '{count} facturas no terminaron de procesarse. Abra las ejecuciones fallidas en n8n, corrija la causa y reinténtelas.',
    unfinishedMore: '{count} más sin mostrar.',
    unfinishedColumns: { file: 'Archivo', received: 'Recibido (Bogotá)', eventId: 'ID del evento' },
    emptyDay: 'No llegaron facturas en las últimas 24 horas.',
    unfinishedHeading: 'Facturas atascadas',
    totalsHeading: 'Totales por proveedor',
    reviewHeading: 'Facturas por revisar',
    dueHeading: 'Vencen en los próximos 7 días',
    overdueHeading: 'Vencidas',
    overdueNote: 'Facturas cuyo vencimiento pasó en los últimos 30 días. Aquí no se registran pagos, así que algunas pueden estar ya pagadas.',
    reviewMore: 'Hay {count} más esperando; filtre la pestaña Invoices por estado review para verlas todas.',
    reviewStale: '{count} más llevan más de 30 días esperando y no se listan.',
    reviewStaleOnly: '{count} llevan más de 30 días esperando y no se listan.',
    waitingToday: 'Llegó hoy',
    waitingOne: 'Esperando 1 día',
    waitingMany: 'Esperando {count} días',
    overdueOne: 'Vencida hace 1 día',
    overdueMany: 'Vencida hace {count} días',
    overdueDue: 'Venció el',
    none: 'Ninguna.',
    pdfLink: 'PDF',
    pdfLinkNumbered: 'PDF, N.º {number}',
    stuckOne: 'atascada',
    stuckMany: 'atascadas',
    reviewNone: 'No hay facturas por revisar.',
    footer: 'Los conteos y totales cubren las 24 horas anteriores a este informe; las listas de revisión y vencidas incluyen facturas anteriores.',
    totalsColumns: { supplier: 'Proveedor', invoices: 'Facturas', total: 'Total' },
    reviewColumns: { supplier: 'Proveedor', invoiceNumber: 'N.º de factura', total: 'Total' },
    dueColumns: { supplier: 'Proveedor', invoiceNumber: 'N.º de factura', due: 'Vence', total: 'Total' },
    unsupportedHeading: 'Adjuntos sin leer',
    unsupportedIntro: 'No son PDF ni ZIP, así que el sistema no los leyó. Revise que ninguno sea una factura.',
    unsupportedMore: '{count} más sin mostrar.',
    unsupportedColumns: { file: 'Archivo', received: 'Recibido (Bogotá)' },
  },
};

interface ErrorAlertStrings {
  subjectPrefix: string;
  /** The next step, on line 2 right under the execution link. */
  action: string;
  failedNode: string;
  error: string;
  execution: string;
  time: string;
}

export const ERROR_ALERT_STRINGS: Record<'en' | 'es', ErrorAlertStrings> = {
  en: {
    subjectPrefix: '[Magdaport] Workflow failed:',
    action: 'Open the execution, fix the cause, then retry it.',
    failedNode: 'Failed node',
    error: 'Error',
    execution: 'Execution',
    time: 'Time',
  },
  es: {
    subjectPrefix: '[Magdaport] Falló el flujo:',
    action: 'Abra la ejecución, corrija la causa y reinténtela.',
    failedNode: 'Nodo fallido',
    error: 'Error',
    execution: 'Ejecución',
    time: 'Hora',
  },
};

interface ApprovalStrings {
  /** "{reasons}" is the reasons' labels joined with "; ". */
  rejected: string;
  badId: string;
  badApprover: string;
  duplicate_key: string;
  not_in_review: string;
  not_found: string;
  row_mismatch: string;
}

/** The note written to `approval_note` when a reviewer's approval is refused. */
export const APPROVAL_STRINGS: Record<'en' | 'es', ApprovalStrings> = {
  en: {
    rejected: 'Not approved: {reasons}. Fix the cells and keep your name in approved_by.',
    badId: 'Not approved: invoice_id must be the number this pipeline wrote.',
    badApprover: 'Not approved: write your name, up to 100 characters, in approved_by.',
    duplicate_key: 'Not approved: another invoice already has this supplier NIT and invoice number.',
    not_in_review: 'Not approved: this invoice is not in review.',
    not_found: 'Not approved: no saved invoice has this invoice_id.',
    row_mismatch: "Not approved: invoice_id and email_id don't belong to the same invoice. Don't edit those two columns.",
  },
  es: {
    rejected: 'No se aprobó: {reasons}. Corrija las celdas y deje su nombre en approved_by.',
    badId: 'No se aprobó: invoice_id debe ser el número que escribió el sistema.',
    badApprover: 'No se aprobó: escriba su nombre, de hasta 100 caracteres, en approved_by.',
    duplicate_key: 'No se aprobó: otra factura ya tiene este NIT de proveedor y número de factura.',
    not_in_review: 'No se aprobó: esta factura no está en revisión.',
    not_found: 'No se aprobó: ninguna factura guardada tiene este invoice_id.',
    row_mismatch: 'No se aprobó: invoice_id y email_id no corresponden a la misma factura. No edite esas dos columnas.',
  },
};
