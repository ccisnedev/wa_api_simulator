# Checklist de Compatibilidad Meta

Este checklist define el criterio de aceptación del simulador como **paso previo real** a la WhatsApp Cloud API de Meta.

Regla de uso:
- Marca `[x]` solo cuando exista prueba automatizada, validación manual documentada o evidencia clara en el código.
- Mantén `[ ]` cuando el comportamiento exista pero no esté probado contra muestras reales de Meta.
- Si una diferencia con Meta es intencional, documéntala explícitamente en vez de tratarla como compatibilidad implícita.

## 1. Contrato HTTP público

- [x] Existe un endpoint único `POST /{phone-number-id}/messages` como superficie pública de envío.
- [x] Existe `GET /{waba-id}/message_templates` con contrato compatible para templates disponibles.
- [x] Existe `GET /{media-id}` para metadata de media.
- [x] Existe `GET /webhook` para verificación `hub.challenge`.
- [ ] Están cubiertos todos los tipos de mensaje que la app consumidora usa en Meta.
- [ ] Las respuestas JSON fueron comparadas campo por campo contra muestras reales de Meta para los casos usados por la app.

## 2. Auth y seguridad

- [x] Los endpoints Meta-compatible exigen `Authorization: Bearer {ACCESS_TOKEN}`.
- [x] Los webhooks salientes usan firma HMAC-SHA256 compatible con Meta.
- [ ] Los errores de auth replican status, body y códigos de Meta en todos los endpoints públicos.

## 3. Semántica de envío y errores

- [x] La ventana de 24 horas se valida y devuelve el code `131026` cuando corresponde.
- [x] Los templates permiten bypass de la ventana de 24 horas dentro del modelo del simulador.
- [ ] El catálogo de errores relevantes para la app consumidora está cubierto con el mismo status y shape que Meta.
- [ ] Está probado que el cliente no confunde “send aceptado” con “delivery real” en los flujos que dependen de status.

## 4. Webhooks

- [x] Los mensajes inbound se normalizan al payload compatible con Meta.
- [x] Los status updates se normalizan al payload compatible con Meta.
- [ ] Existen fixtures o capturas reales de Meta para comparar payloads de texto, media y status.
- [ ] Las diferencias de ordering, retry o deduplicación frente a Meta están documentadas en un solo lugar.

## 5. Media

- [x] La media recibida se materializa localmente y queda direccionable por `media_id`.
- [x] El endpoint de metadata expone `url`, `mime`, `sha256` y tamaño de archivo.
- [ ] El comportamiento de expiración o TTL de URLs de media está validado o documentado frente a Meta.
- [ ] Los límites de tamaño y errores de media usados por la app están alineados con Meta.

## 6. Separación entre contrato público y plano interno

- [x] `/health`, `/dashboard` y `/api/session/*` están definidos como endpoints internos del simulador.
- [ ] Ningún flujo de negocio depende de endpoints internos para un comportamiento que en producción recaerá en Meta.

## 7. Evidencia de compatibilidad

- [ ] Existen contract tests o fixtures basados en respuestas/webhooks reales de Meta.
- [ ] Existe al menos una prueba de migración: mismo cliente contra simulador y luego contra Meta con cambio mínimo de configuración.
- [ ] Las desviaciones intencionales frente a Meta están listadas explícitamente.

## 8. Gate de release

- [x] El README deja claro que el objetivo es compatibilidad con Meta, no una API propia alternativa.
- [ ] Esta checklist se revisa antes de cada release relevante.
- [ ] Los cambios que amplían funcionalidad no degradan fidelidad de contrato en rutas ya expuestas.