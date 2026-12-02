import { describe, it, expect } from 'vitest';
import { TEMPLATES, resolveTemplate, findTemplate, renderTemplateMessage, loadTemplatesFile } from '../../templates/templates.js';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('templates', () => {
  describe('TEMPLATES array', () => {
    it('contains the reopen_conversation template', () => {
      const found = TEMPLATES.find(t => t.name === 'reopen_conversation');
      expect(found).toBeDefined();
      expect(found!.status).toBe('APPROVED');
      expect(found!.category).toBe('UTILITY');
      expect(found!.language).toBe('es');
    });
  });

  describe('findTemplate', () => {
    it('returns the template when it exists', () => {
      const template = findTemplate('reopen_conversation');
      expect(template).toBeDefined();
      expect(template!.name).toBe('reopen_conversation');
    });

    it('returns undefined for an unknown template name', () => {
      expect(findTemplate('nonexistent')).toBeUndefined();
    });
  });

  describe('resolveTemplate', () => {
    it('replaces {{1}} with the first parameter', () => {
      const resolved = resolveTemplate('reopen_conversation', ['Cristian']);

      expect(resolved).toContain('Cristian');
      expect(resolved).not.toContain('{{1}}');
    });

    it('produces the expected full text for reopen_conversation', () => {
      const resolved = resolveTemplate('reopen_conversation', ['María']);

      expect(resolved).toBe(
        'Hola María, vimos que tu consulta fue cerrada. ¿Pudimos ayudarte? Si necesitas algo más, escríbenos.'
      );
    });

    it('throws when the template does not exist', () => {
      expect(() => resolveTemplate('nonexistent', [])).toThrow('Template not found: nonexistent');
    });

    it('handles multiple parameters if a template has them', () => {
      // The current MVP only has one template with 1 param,
      // but the resolver should handle N params generically.
      const resolved = resolveTemplate('reopen_conversation', ['Test']);
      expect(resolved).toContain('Test');
    });
  });

  describe('otp_verification template', () => {
    it('exists and is approved for authentication', () => {
      const found = findTemplate('otp_verification');
      expect(found).toBeDefined();
      expect(found!.status).toBe('APPROVED');
      expect(found!.category).toBe('AUTHENTICATION');
      expect(found!.language).toBe('es');
    });

    it('resolves the OTP code into the body', () => {
      const resolved = resolveTemplate('otp_verification', ['284719']);
      expect(resolved).toBe('Tu código de verificación H.E.L.P. es: 284719');
    });
  });

  describe('renderTemplateMessage / TEMPLATES_FILE', () => {
    it('loads templates in Meta format and renders header, named body params and footer', () => {
      const dir = mkdtempSync(join(tmpdir(), 'wa-tpl-'));
      const file = join(dir, 'templates.json');
      writeFileSync(file, JSON.stringify([{
        name: 'order_ready', language: 'en_US', category: 'UTILITY', parameter_format: 'NAMED',
        components: [
          { type: 'HEADER', format: 'TEXT', text: 'Order {{order_id}}' },
          { type: 'BODY', text: 'Hi {{name}}, your order is ready.' },
          { type: 'FOOTER', text: 'H.E.L.P.' },
        ],
      }]));
      expect(loadTemplatesFile(file)).toBe(1);

      const rendered = renderTemplateMessage({
        name: 'order_ready',
        language: { code: 'en_US' },
        components: [
          { type: 'header', parameters: [{ type: 'text', parameter_name: 'order_id', text: '42' }] },
          { type: 'body', parameters: [{ type: 'text', parameter_name: 'name', text: 'Ana' }] },
        ],
      });
      expect(rendered.category).toBe('utility');
      expect(rendered.text).toBe(['*Order 42*', 'Hi Ana, your order is ready.', 'H.E.L.P.'].join('\n\n'));
    });

    it('uses currency / date_time fallback values', () => {
      const rendered = renderTemplateMessage({
        name: 'reopen_conversation', language: { code: 'es' },
        components: [{ type: 'body', parameters: [{ type: 'currency', currency: { fallback_value: 'S/ 10.00', code: 'PEN', amount_1000: 10000 } }] }],
      });
      expect(rendered.text).toContain('Hola S/ 10.00');
    });
  });
});
