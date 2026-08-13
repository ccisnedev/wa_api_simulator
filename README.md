# WhatsApp API Simulator

> Simulador local de la WhatsApp Cloud API de Meta, basado en **Baileys v7** + **Express 4** + **TypeScript (ESM)**.

---

## Descripción

El simulador expone endpoints compatibles con la API de Meta para WhatsApp Business y toma la paridad de contrato como objetivo de diseño. Cualquier aplicación que consuma la Cloud API de Meta debe poder usar este simulador sin cambios en su integración principal. La migración objetivo es pasar a Meta real con cambios mínimos de configuración, no con reescritura de flujos.

## Objetivo de diseño

El objetivo del simulador es **paridad de contrato** con la WhatsApp Cloud API de Meta.

- Una aplicación cliente debe poder integrarse aquí primero y luego migrar a Meta con el menor cambio posible.
- La migración objetivo es: cambiar la URL base y registrar el webhook en Meta Dashboard.
- La superficie pública del producto son los endpoints **Meta-compatible**.
- Los endpoints `/health`, `/dashboard` y `/api/session/*` existen solo como plano administrativo del simulador.
- La prioridad de diseño es **fidelidad de contrato** por encima de amplitud funcional: rutas, auth, payloads, códigos de error, webhooks y semántica observable importan más que agregar features generales de WhatsApp.

En otras palabras: esto no busca ser un gateway genérico de automatización de WhatsApp. Busca ser un paso previo real a la integración con Meta.

Referencias de diseño:
- Spec ejecutable: [docs/spec/HELP_whatsapp_simulator_spec.md](docs/spec/HELP_whatsapp_simulator_spec.md)
- Checklist operativa: [docs/meta-compatibility-checklist.md](docs/meta-compatibility-checklist.md)
- Roadmap de producto: [docs/roadmap.md](docs/roadmap.md)

El roadmap del proyecto está gobernado por una regla simple: si una decisión no
acerca al simulador al escenario donde migrar a Meta implica cambiar
configuración en lugar de reescribir flujos, entonces no está alineada con el
objetivo principal del producto.

Funcionalidades principales:
- Envío/recepción de mensajes vía Baileys (WhatsApp Web)
- Resolución outbound PN → LID cuando el mapping está disponible
- Webhooks con firma HMAC-SHA256 idénticos a los de Meta
- Validación de ventana de 24 horas (error code `131026`)
- Templates hardcodeados con resolución de parámetros
- Descarga eager de media + endpoints de acceso
- Dashboard web para gestión de sesión (QR, estado, logout)
- Logs de updates y receipts para depurar entrega saliente

---

## Requisitos previos

- **Node.js 20 LTS** o superior
- Un teléfono con WhatsApp para vincular la sesión

---

## Setup

```bash
# 1. Instalar dependencias
npm install

# 2. Configurar variables de entorno
cp .env.example .env
# Editar .env con tus valores

# Matar si hay algo en :3001
Get-NetTCPConnection -LocalPort 3001 -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }

# 3. Iniciar en modo desarrollo
npm run dev

# 4. Abrir el dashboard para vincular WhatsApp
# http://localhost:3001/dashboard
```

---

## Scripts

| Comando | Descripción |
|---|---|
| `npm run dev` | Inicia con hot-reload (tsx watch) |
| `npm run build` | Compila TypeScript a `dist/` |
| `npm start` | Ejecuta la versión compilada |
| `npm test` | Ejecuta todos los tests (Vitest) |
| `npm run test:watch` | Tests en modo watch |

---

## Endpoints

### Meta-compatible

Estos son los endpoints que definen el contrato público del simulador y deben mantenerse alineados con Meta.

| Método | Ruta | Descripción |
|---|---|---|
| `POST` | `/{phone-number-id}/messages` | Enviar mensaje (text, template) |
| `GET` | `/{media-id}` | Metadatos de media (url, mime, sha256) |
| `GET` | `/media/download/{media-id}` | Descarga binaria de media |
| `GET` | `/{waba-id}/message_templates` | Lista de templates disponibles |
| `GET` | `/webhook` | Verificación hub.challenge |

### Internos (simulador)

Estos endpoints no forman parte de la compatibilidad con Meta. Existen para operar, diagnosticar y re-vincular el simulador durante desarrollo o despliegue.

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/health` | Estado de la sesión Baileys |
| `GET` | `/dashboard` | Dashboard web (QR, estado, logout) |
| `GET` | `/api/session/status` | Estado JSON de la sesión |
| `POST` | `/api/session/logout` | Cerrar sesión y borrar credenciales |
| `POST` | `/api/session/reconnect` | Reconectar sesión |

---

## Dashboard

Accede a `http://localhost:3001/dashboard` para:

1. **Vincular WhatsApp** — Escanea el código QR desde tu teléfono
2. **Ver estado** — Indicador de conexión (connected/connecting/disconnected)
3. **Cerrar sesión** — Botón para desconectar y borrar credenciales
4. **Reconectar** — Botón para reiniciar la conexión

El dashboard hace polling cada 2 segundos al endpoint `/api/session/status`.

---

## Variables de entorno

| Variable | Requerida | Default | Descripción |
|---|---|---|---|
| `PORT` | No | `3001` | Puerto del servidor |
| `PHONE_NUMBER` | Sí | — | Número de teléfono vinculado |
| `PHONE_NUMBER_ID` | Sí | — | ID del número (para rutas Meta) |
| `WABA_ID` | Sí | — | WhatsApp Business Account ID |
| `ACCESS_TOKEN` | Sí | — | Token de autenticación para endpoints |
| `CALLBACK_URL` | Sí | — | URL donde enviar webhooks |
| `VERIFY_TOKEN` | Sí | — | Token para verificación hub.challenge |
| `APP_SECRET` | Sí | — | Secreto para firma HMAC de webhooks |
| `MEDIA_DIR` | No | `./media` | Directorio para archivos de media |
| `MEDIA_MAX_SIZE_MB` | No | `100` | Tamaño máximo de media en MB |

---

## Arquitectura

```
┌─────────────────────────────────────────────┐
│            Express HTTP Server              │
│  ┌───────────┬────────────┬──────────────┐  │
│  │ Messages  │ Templates  │    Media     │  │
│  │  Route    │   Route    │    Route     │  │
│  └─────┬─────┴────────────┴──────┬───────┘  │
│        │                         │          │
│  ┌─────▼─────┐           ┌──────▼───────┐  │
│  │  Baileys   │           │  Simulator   │  │
│  │  Session   │           │    State     │  │
│  │  Manager   │           │  (JSON file) │  │
│  └─────┬─────┘           └──────────────┘  │
│        │                                    │
│  ┌─────▼──────────────────────────────────┐ │
│  │         Webhook Dispatcher             │ │
│  │    (HMAC-SHA256 signed POST)           │ │
│  └────────────────────────────────────────┘ │
└─────────────────────────────────────────────┘
         │                    ▲
         ▼                    │
   WhatsApp Web          Your Application
   (via Baileys)         (callback URL)
```

---

## Troubleshooting

| Problema | Solución |
|---|---|
| QR no aparece en dashboard | Verificar que el servidor está corriendo. Revisar logs por errores de Baileys. |
| Sesión se desconecta frecuentemente | Normal en WhatsApp Web. El simulador reconecta automáticamente (máx 5 intentos con backoff). |
| Error `131026` al enviar mensaje | La ventana de 24h expiró. El usuario debe enviar un mensaje primero, o usar un template. |
| `503` al enviar mensaje + `/health` desconectado | La sesión fue invalidada o reemplazada. Re-vincular por QR. Ver [docs/alerta-conflicto-sesion.md](docs/alerta-conflicto-sesion.md). |
| `401 Unauthorized` en endpoints | Verificar que el header `Authorization: Bearer {ACCESS_TOKEN}` es correcto. |
| Media no se descarga | Verificar permisos de escritura en `MEDIA_DIR`. |
| `statusCode=401` + container en loop | **Bloqueo temporal de WhatsApp.** Ver [docs/alerta-bloqueo.md](docs/alerta-bloqueo.md). |

---

## Criterio de aceptación

El simulador cumple su objetivo cuando una aplicación cliente puede usar los endpoints Meta-compatible y luego apuntar a Meta real con cambios mínimos, idealmente solo:

1. Cambiar la URL base.
2. Registrar el webhook en Meta Dashboard.
3. Mantener el mismo manejo de auth, payloads, errores y webhooks.

Usa [docs/meta-compatibility-checklist.md](docs/meta-compatibility-checklist.md) como checklist de release y de diseño.
Usa [docs/roadmap.md](docs/roadmap.md) como guía para priorizar trabajo sin desviar el producto hacia un contrato distinto al de Meta.

---

## Stack técnico

| Capa | Tecnología |
|---|---|
| Runtime | Node.js 20 LTS |
| Framework HTTP | Express 4 |
| WhatsApp | @whiskeysockets/baileys v7 |
| Lenguaje | TypeScript (ESM) |
| Tests | Vitest |
| Persistencia | JSON file (`state.json`) |
| Media | Sistema de archivos local |

---

*WhatsApp API Simulator*
