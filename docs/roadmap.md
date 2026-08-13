# Roadmap

## Tesis del producto

wa_api existe para que una aplicación pueda integrarse primero contra este
simulador y, cuando llegue el momento de pasar a la WhatsApp Cloud API real de
Meta, la migración requiera cambios mínimos.

La tesis central del producto es esta:

1. Durante MVP y etapas tempranas, el cliente integra contra wa_api.
2. Cuando necesite pasar a Meta real, debería bastar con:
	 - reemplazar la URL base por la URL real de Meta;
	 - registrar el webhook en Meta Dashboard.
3. El resto de la integración debería seguir funcionando igual en lo esencial:
	 auth, payloads, rutas Meta-compatible, errores observables y webhooks.

Si para migrar a Meta hay que reescribir lógica de aplicación, entonces el
simulador no cumplió su objetivo principal.

## North Star

El north star del proyecto es paridad de contrato con la WhatsApp Cloud API de
Meta, no paridad interna de implementación.

Eso implica priorizar:

- compatibilidad de endpoints públicos;
- compatibilidad de autenticación y códigos HTTP;
- compatibilidad de payloads de request y response;
- compatibilidad de webhooks, firma y semántica observable;
- compatibilidad de errores y restricciones operativas relevantes.

Y explícitamente no implica copiar cada detalle interno de Meta ni convertir el
producto en un gateway genérico de automatización de WhatsApp.

## Regla de producto

Toda decisión de roadmap debe responder esta pregunta:

> ¿Esto acerca o aleja al simulador del escenario donde una app pueda migrar a
> Meta cambiando configuración y no reescribiendo flujos?

Si una feature agrega capacidad pero rompe esa disciplina, no debe ser
prioritaria.

## Frentes prioritarios

### 1. Endurecer la paridad Meta-compatible

Prioridad máxima para todo gap que afecte la promesa de migración simple:

- rutas y shape de payloads;
- validaciones y códigos de error;
- webhooks entrantes y salientes;
- media y templates;
- comportamiento observable de ventanas, estados y delivery.

### 2. Reducir dependencias del plano administrativo

El dashboard, `/health` y `/api/session/*` deben seguir existiendo como plano
operativo del simulador, pero no deben contaminar el contrato que consume la
aplicación cliente.

La app integradora debe depender de los endpoints Meta-compatible, no de APIs
internas del simulador.

### 3. Medir compatibilidad con evidencia

El roadmap debe seguir empujando:

- spec ejecutable;
- tests de contrato;
- checklist de compatibilidad;
- documentación de gaps conocidos frente a Meta.

La compatibilidad no debe quedar como una afirmación de marketing, sino como un
objetivo verificable.

### 4. Operación realista para entornos MVP

El simulador debe ser suficientemente sólido para correr como backend real de un
MVP:

- despliegue repetible;
- persistencia de sesión;
- recuperación ante caídas;
- observabilidad suficiente para diagnosticar desvíos respecto a Meta.

La robustez operativa importa porque un simulador frágil no sirve como etapa
previa real a producción.

## Qué sí es éxito

Consideramos que la hoja de ruta va en la dirección correcta cuando:

- una app puede desarrollar y validar su integración completa contra wa_api;
- el código cliente no necesita ramas especiales para “modo simulador”;
- el cambio a Meta real se limita principalmente a configuración;
- los desvíos conocidos respecto a Meta están documentados y son deliberados.

## Qué no es éxito

No sería éxito:

- obligar al cliente a reescribir flujos al migrar a Meta;
- exponer features del simulador que no existen en Meta como parte del contrato
	principal;
- depender del dashboard o endpoints internos para casos que deberían resolverse
	por la API Meta-compatible;
- crecer en features a costa de perder fidelidad de contrato.

## Próximas decisiones de roadmap

Cada nuevo bloque de trabajo debería caer en una de estas categorías:

1. cerrar una diferencia observable respecto a Meta;
2. reforzar una garantía de compatibilidad ya prometida;
3. mejorar operación y soporte del simulador sin tocar el contrato público;
4. documentar explícitamente un límite donde todavía no exista paridad.

Ese criterio mantiene el proyecto enfocado en su promesa principal: ser una
etapa de integración previa a Meta real, no un producto paralelo con contrato
propio.
