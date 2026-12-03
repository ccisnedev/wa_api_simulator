# Checklist de Compatibilidad Meta

Este checklist define el criterio de aceptación del simulador como **paso previo real** a la WhatsApp Cloud API de Meta.

Regla de uso:
- Marca `[x]` solo cuando exista prueba automatizada, validación manual documentada o evidencia clara en el código.
- Mantén `[ ]` cuando el comportamiento exista pero no esté probado contra muestras reales de Meta.
- Si una diferencia con Meta es intencional, documéntala explícitamente en vez de tratarla como compatibilidad implícita.

## 1. Contrato HTTP público

- [x] Existe un endpoint único `POST /{phone-number-id}/messages` como superficie pública de envío.
- [x] Existe `GET /{waba-id}/message_templates` con contrato compatible para templates disponibles.
- [x] Existen `GET /{media-id}`, `DELETE /{media-id}` y `POST /{phone-number-id}/media`.
- [x] Todas las rutas aceptan el prefijo de versión Graph (`/v27.0/...`).
- [x] Existe `GET /webhook` para verificación `hub.challenge`.
- [x] Tipos de envío: text, template, image, video, audio, document, sticker, reaction, location, contacts, `context`; interactive responde `131051` (desviación documentada).
- [ ] Las respuestas JSON fueron comparadas campo por campo contra muestras reales de Meta para los casos usados por la app.

## 2. Auth y seguridad

- [x] Los endpoints Meta-compatible exigen `Authorization: Bearer {ACCESS_TOKEN}`.
- [x] Los webhooks salientes usan firma HMAC-SHA256 compatible con Meta.
- [x] Los errores de auth replican status, body y códigos de Meta (401 + `190`) en todos los endpoints públicos.

## 3. Semántica de envío y errores

- [x] Fuera de la ventana de 24 horas el envío se acepta y llega un status `failed` con `131047`, como en Meta.
- [x] Los templates permiten bypass de la ventana de 24 horas dentro del modelo del simulador.
- [x] El catálogo de errores relevantes (100, 190, 131000, 131008, 131009, 131047, 131048, 131051, 131052, 131053, 132000, 132001) tiene el shape Graph.
- [ ] Está probado que el cliente no confunde “send aceptado” con “delivery real” en los flujos que dependen de status.

## 4. Webhooks

- [x] Los mensajes inbound se normalizan al payload compatible con Meta.
- [x] Los status updates se normalizan al payload compatible con Meta.
- [ ] Existen fixtures o capturas reales de Meta para comparar payloads de texto, media y status.
- [x] Diferencias de retry documentadas: wa_api reintenta 5 veces con backoff (Meta, hasta 7 días); statuses ordenados por mensaje y solo hacia adelante.

## 5. Media

- [x] La media recibida se materializa localmente y queda direccionable por `media_id`.
- [x] El endpoint de metadata expone `messaging_product`, `url`, `mime_type`, `sha256`, `file_size` e `id`.
- [x] URL de descarga firmada, con bearer y vigencia de 5 minutos (404 al fallar); ids expiran a 30 días (subidos) y 7 días (recibidos).
- [x] Límites de tamaño/MIME de Meta por tipo; media recibida demasiado grande → `unsupported` con `131052`; link no descargable → `failed` con `131053`.

## 6. Separación entre contrato público y plano interno

- [x] `/health`, `/dashboard` y `/api/session/*` están definidos como endpoints internos del simulador.
- [ ] Ningún flujo de negocio depende de endpoints internos para un comportamiento que en producción recaerá en Meta.

## 7. Evidencia de compatibilidad

- [ ] Existen contract tests o fixtures basados en respuestas/webhooks reales de Meta.
- [ ] Existe al menos una prueba de migración: mismo cliente contra simulador y luego contra Meta con cambio mínimo de configuración.
- [x] Las desviaciones intencionales están listadas en la matriz de contrato del README (interactive, grupos/BSUID, templates como texto, reintentos).

## 8. Gate de release

- [x] El README deja claro que el objetivo es compatibilidad con Meta, no una API propia alternativa.
- [ ] Esta checklist se revisa antes de cada release relevante.
- [ ] Los cambios que amplían funcionalidad no degradan fidelidad de contrato en rutas ya expuestas.