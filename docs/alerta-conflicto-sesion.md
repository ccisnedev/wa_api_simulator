# Alerta: Conflicto de sesión y caída por error no controlado

> **Severidad:** Alta — puede dejar el simulador caído aunque la VM y Docker estén sanos.  
> **Aplica a:** Cualquier instancia de wa_api desplegada con Baileys.

---

## Qué es

Este incidente ocurre cuando WhatsApp invalida la sesión activa porque **otro dispositivo o proceso toma control de la cuenta**. En los logs de Baileys aparece como `statusCode=401` con `error=Stream Errored (conflict)`.

El conflicto por sí solo no debería tumbar el simulador. El problema real fue que la app seguía intentando enviar mensajes con la sesión ya invalidada, lo que disparaba un error no controlado (`Session not connected`) y mataba el proceso Node.

---

## Cadena causal del incidente 2026-05-30

1. La sesión de `wa-api-s1` estaba sana y conectada.
2. WhatsApp emitió `statusCode=401 error=Stream Errored (conflict)`.
3. Baileys perdió la sesión y las credenciales quedaron inválidas.
4. H.E.L.P. siguió llamando `POST /:phoneNumberId/messages` para enviar OTP.
5. El adaptador intentó enviar sobre una sesión ya cerrada y lanzó `Error: Session not connected`.
6. Ese error no estaba contenido en la ruta ni en el proceso principal, así que Node terminó.
7. Docker reinició el contenedor solo 3 veces (`restart: on-failure:3`) y luego lo dejó muerto.
8. Caddy quedó sin upstream y devolvió `502`; H.E.L.P. terminó mostrando `500` al usuario final.

---

## Síntomas

| Señal | Detalle |
|---|---|
| `statusCode=401 error=Stream Errored (conflict)` | La sesión fue reemplazada o tomada por otro dispositivo |
| `Error: Session not connected` | La app intentó enviar con la sesión inválida |
| `POST /messages` devuelve `503` | Comportamiento esperado después del fix; antes crasheaba |
| `POST /messages` dispara `502` desde Caddy | El contenedor ya está muerto |
| `/health` devuelve `{"status":"error","session":"disconnected","reason":"not_started"}` | La sesión quedó sin credenciales y requiere QR |

---

## Causa raíz

La causa raíz fue una combinación de **evento externo + defecto interno + política de restart insuficiente**:

- **Evento externo:** WhatsApp invalidó la sesión por conflicto (`401 conflict`).
- **Defecto interno:** la ruta de mensajes no contenía el error `Session not connected`.
- **Agravamiento operacional:** Docker dejaba el contenedor muerto después de 3 fallos consecutivos.

La VM no fue la causa. Durante la auditoría se confirmó:

- Sin OOM killer
- Sin reinicio de VM
- Disco y memoria en niveles normales
- `wa-api-s2` siguió sano porque no sufrió el `401 conflict`

---

## Protección aplicada

### P1 — La ruta de mensajes ya no crashea

`POST /:phoneNumberId/messages` ahora captura fallos de sesión y responde `503` con un error explícito (`code: 131000`) en vez de dejar caer el proceso.

### P2 — El adaptador Baileys traduce el fallo a un estado conocido

`BaileysSession.asMessageSender()` valida `connected` antes de enviar y convierte errores como `session not connected`, `connection closed` o `stream errored` en un único estado manejable.

### P3 — Red de seguridad a nivel de proceso

`main.ts` ahora registra `uncaughtException` y `unhandledRejection` para que un error no controlado no mate el proceso Node.

### P4 — Política de restart endurecida

El deploy genera `restart: unless-stopped` en lugar de `on-failure:3`, para que un crash no deje la instancia permanentemente muerta.

### P5 — Backups de sesión

Se creó el bucket `gs://wa-sim-cacsi-backups` y se validó `05-backup.ps1` con un backup real de `s2`. Esto reduce el tiempo de recuperación cuando la sesión necesita ser restaurada o re-vinculada.

---

## Respuesta operativa

### Si aparece `401 conflict`

1. Verificar `/health`.
2. Si `/messages` responde `503`, el proceso está sano y la protección funcionó.
3. Re-vincular la sesión por dashboard/QR.
4. No enviar tráfico inmediatamente después del QR; esperar estabilización.
5. Ejecutar backup de la sesión recuperada.

### Si el contenedor ya está muerto

1. Revisar logs para confirmar `Session not connected` o `401 conflict`.
2. Verificar que la imagen desplegada incluya la versión con el fix.
3. Confirmar que la política de restart sea `unless-stopped`.

---

## Lecciones aprendidas

### L1 — `401` no siempre significa bloqueo

Hay al menos dos familias distintas:

- `401 Connection Failure`: probable bloqueo temporal de WhatsApp.
- `401 Stream Errored (conflict)`: sesión reemplazada o tomada por otro dispositivo.

No tratarlas como el mismo incidente.

### L2 — Un servicio de integración no debe caerse por una dependencia desconectada

Si WhatsApp está caído o desconectado, el simulador debe degradar a `503`, no crashear.

### L3 — El restart policy no reemplaza el manejo de errores

Docker puede ayudar a recuperarse, pero no corrige fallos lógicos. Si la app crashea por la misma causa una y otra vez, el restart automático solo maquilla el problema.

### L4 — Los backups de sesión son parte del runbook, no una mejora opcional

Cuando no existe backup, cualquier conflicto o logout obliga a re-vincular manualmente y alarga la ventana de caída.
