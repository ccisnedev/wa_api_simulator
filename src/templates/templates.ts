import { readFileSync } from 'node:fs';
import { MetaError, missingParam } from '../meta/errors.js';
import type { PricingCategory } from '../state/simulator-state.js';

/**
 * Message templates, stored in Meta's template format
 * (https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview).
 *
 * wa_api cannot create or approve templates; it ships two defaults and can load more from a JSON
 * file (`TEMPLATES_FILE`, an array of templates in the same format). WhatsApp Web cannot render real
 * templates, so a template send is delivered as formatted text (header/body/footer); buttons are
 * not rendered.
 */

export type TemplateComponentType = 'HEADER' | 'BODY' | 'FOOTER' | 'BUTTONS';

export interface TemplateComponent {
  type: TemplateComponentType;
  format?: 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT' | 'LOCATION';
  text?: string;
  buttons?: Array<Record<string, unknown>>;
  example?: Record<string, unknown>;
}

export interface Template {
  id: string;
  name: string;
  status: 'APPROVED' | 'REJECTED' | 'PENDING' | 'PAUSED' | 'DISABLED';
  category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
  language: string;
  parameter_format?: 'POSITIONAL' | 'NAMED';
  components: TemplateComponent[];
}

const DEFAULT_TEMPLATES: Template[] = [
  {
    id: 'sim_template_001',
    name: 'reopen_conversation',
    status: 'APPROVED',
    category: 'UTILITY',
    language: 'es',
    parameter_format: 'POSITIONAL',
    components: [
      {
        type: 'BODY',
        text: 'Hola {{1}}, vimos que tu consulta fue cerrada. ¿Pudimos ayudarte? Si necesitas algo más, escríbenos.',
        example: { body_text: [['María']] },
      },
    ],
  },
  {
    id: 'sim_template_002',
    name: 'otp_verification',
    status: 'APPROVED',
    category: 'AUTHENTICATION',
    language: 'es',
    parameter_format: 'POSITIONAL',
    components: [
      {
        type: 'BODY',
        text: 'Tu código de verificación H.E.L.P. es: {{1}}',
        example: { body_text: [['284719']] },
      },
    ],
  },
];

/** Live template registry (defaults + TEMPLATES_FILE). Exported for the listing endpoint. */
export const TEMPLATES: Template[] = [...DEFAULT_TEMPLATES];

/** Loads templates from a JSON file (array in Meta's format). Same name+language replaces a default. */
export function loadTemplatesFile(filePath: string): number {
  const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Template[];
  if (!Array.isArray(parsed)) throw new Error(`${filePath} must contain a JSON array of templates`);
  for (const template of parsed) {
    if (!template?.name || !template.language || !Array.isArray(template.components)) {
      throw new Error(`Invalid template in ${filePath}: ${JSON.stringify(template)?.slice(0, 120)}`);
    }
    const index = TEMPLATES.findIndex(t => t.name === template.name && t.language === template.language);
    const normalized: Template = {
      ...template,
      status: template.status ?? 'APPROVED',
      category: template.category ?? 'UTILITY',
      id: template.id ?? `tpl_${template.name}_${template.language}`,
    };
    if (index >= 0) TEMPLATES[index] = normalized; else TEMPLATES.push(normalized);
  }
  return parsed.length;
}

/** Finds a template by name (and language, when given). */
export function findTemplate(name: string, language?: string): Template | undefined {
  return TEMPLATES.find(t => t.name === name && (language === undefined || t.language === language));
}

function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(/\{\{\s*([\w]+)\s*\}\}/g)].map(m => m[1]!))];
}

function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{\s*([\w]+)\s*\}\}/g, (whole, key: string) => values[key] ?? whole);
}

/**
 * Resolves a template body by name with positional parameters.
 * Kept for backwards compatibility; the send path uses renderTemplateMessage.
 */
export function resolveTemplate(name: string, params: string[]): string {
  const template = findTemplate(name);
  if (!template) {
    throw new Error(`Template not found: ${name}`);
  }
  const body = template.components.find(c => c.type === 'BODY');
  if (!body?.text) {
    throw new Error(`Template ${name} has no BODY component`);
  }
  const values: Record<string, string> = {};
  params.forEach((p, i) => { values[String(i + 1)] = p; });
  return fill(body.text, values);
}

/** Text value of a template parameter, as WhatsApp would display it. */
function parameterText(param: any, component: string): string {
  switch (param?.type) {
    case 'text': return String(param.text ?? '');
    case 'currency': return String(param.currency?.fallback_value ?? '');
    case 'date_time': return String(param.date_time?.fallback_value ?? '');
    default:
      throw new MetaError({
        code: 132012,
        details: `${component}: parameter type ${String(param?.type)} is not supported in a ${component} text component.`,
      });
  }
}

function bindParameters(
  componentName: string,
  text: string,
  requestParams: any[] | undefined,
  named: boolean,
): string {
  const expected = placeholders(text);
  const params = requestParams ?? [];
  if (params.length !== expected.length) {
    throw new MetaError({
      code: 132000,
      details: `${componentName}: number of localizable_params (${params.length}) does not match the expected number of params (${expected.length})`,
    });
  }
  const values: Record<string, string> = {};
  params.forEach((param, i) => {
    const key = named ? String(param?.parameter_name ?? '') : expected[i]!;
    if (named && !expected.includes(key)) {
      throw new MetaError({ code: 132000, details: `${componentName}: unknown parameter_name "${key}"` });
    }
    values[key] = parameterText(param, componentName);
  });
  return fill(text, values);
}

export interface RenderedTemplate {
  template: Template;
  category: PricingCategory;
  /** Text delivered through WhatsApp Web. */
  text: string;
  /** Media header parameter (image/video/document object from the request), when the template has one. */
  headerMedia?: { format: 'IMAGE' | 'VIDEO' | 'DOCUMENT'; media: any };
}

/**
 * Validates a Cloud API `template` object against the registry and renders it, applying Meta's
 * rules: name + language must exist (132001), parameter counts must match (132000).
 */
export function renderTemplateMessage(request: any): RenderedTemplate {
  if (!request?.name) throw missingParam('template[name]');
  const languageCode = request.language?.code;
  if (!languageCode) throw missingParam('template[language]');

  const template = findTemplate(request.name, languageCode);
  if (!template || template.status !== 'APPROVED') {
    throw new MetaError({
      code: 132001,
      details: `template name (${request.name}) does not exist in ${languageCode}`,
    });
  }

  const named = template.parameter_format === 'NAMED';
  const requestComponents: any[] = Array.isArray(request.components) ? request.components : [];
  const paramsFor = (type: string) =>
    requestComponents.find(c => String(c?.type).toLowerCase() === type)?.parameters as any[] | undefined;

  const parts: string[] = [];
  let headerMedia: RenderedTemplate['headerMedia'];

  const header = template.components.find(c => c.type === 'HEADER');
  if (header) {
    const format = header.format ?? 'TEXT';
    if (format === 'TEXT' && header.text) {
      parts.push(`*${bindParameters('header', header.text, paramsFor('header'), named)}*`);
    } else if (format === 'IMAGE' || format === 'VIDEO' || format === 'DOCUMENT') {
      const param = paramsFor('header')?.[0];
      const key = format.toLowerCase();
      if (!param?.[key]) {
        throw new MetaError({
          code: 132000,
          details: `header: number of localizable_params (0) does not match the expected number of params (1)`,
        });
      }
      headerMedia = { format, media: param[key] };
    }
  }

  const body = template.components.find(c => c.type === 'BODY');
  if (body?.text) parts.push(bindParameters('body', body.text, paramsFor('body'), named));

  const footer = template.components.find(c => c.type === 'FOOTER');
  if (footer?.text) parts.push(footer.text);

  return {
    template,
    category: template.category.toLowerCase() as PricingCategory,
    text: parts.join('\n\n'),
    ...(headerMedia ? { headerMedia } : {}),
  };
}
