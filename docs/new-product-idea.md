# Nuevo proyecto - idea general

## Resumen

Este nuevo proyecto no es una evolucion directa de wa_api ni una refactorizacion
del core actual. wa_api queda como producto legacy y como referencia de
aprendizaje. El nuevo producto se construira desde cero como una herramienta
para desarrolladores con objetivo comercial claro: cobrar por una plataforma que
permita empezar rapido con un numero real y, mas adelante, construir
aplicaciones conversacionales mas completas.

La version v1 del producto sera un sandbox multitenant para una API de estilo
Meta-compatible basada en un simulador. El objetivo inicial no es ofrecer todas
las capacidades futuras, sino resolver muy bien el primer problema: permitir
que un desarrollador se registre, conecte su numero, escanee un QR y comience a
usar una API util sin atravesar toda la complejidad inicial del onboarding de
Meta.

Kapso sirve aqui como benchmark de mercado, no como referencia de alcance para
v1. Kapso ya opera mas arriba en la cadena de valor: integracion oficial,
embedded signup, onboarding de clientes hacia Meta e infraestructura lista para
productos SaaS. Este nuevo producto empieza un paso antes: prototipos, MVPs y
productos pequenos construidos con numeros propios y una capa simulada en lugar
de integracion oficial directa con Meta.

El nombre comercial aun no esta definido y no debe hacer referencia directa a
Meta ni a WhatsApp.

## Problema

El onboarding oficial de Meta para WhatsApp Business es pesado para muchos
casos tempranos:

- requiere crear cuentas y aplicaciones en Meta;
- exige configuraciones iniciales que introducen friccion;
- complica el time-to-first-message para equipos pequenos;
- obliga a resolver detalles de webhook, auth y setup antes de validar el caso
  de negocio.

Para un MVP o una etapa temprana, mucha gente no quiere empezar por esa
complejidad. Solo quiere registrar un numero y comenzar a integrar.

## Posicionamiento frente a Kapso

Kapso representa una capa mas madura del mercado: infraestructura oficial para
desarrolladores y empresas que ya quieren operar sobre la API real de Meta.

Este producto v1 no intenta empezar ahi. Su posicionamiento inicial es anterior
a Kapso:

- Kapso ayuda a integrar WhatsApp oficial dentro de un producto;
- este producto ayuda a dar vida a una idea antes de necesitar WhatsApp
  oficial;
- Kapso resuelve el salto a produccion sobre Meta;
- este producto resuelve el salto de idea a prototipo operable;
- Kapso parte del supuesto de que ya quieres integracion oficial;
- este producto parte del supuesto de que aun no quieres o no puedes pasar por
  Meta.

La propuesta de valor inicial no es competir por completitud frente a Kapso,
sino por velocidad de arranque, menor friccion y uso de numeros propios.

En otras palabras: si Kapso es una capa para escalar productos sobre WhatsApp
oficial, este proyecto quiere ser la capa para empezar a construir antes de eso.

## Tesis del producto

La tesis del producto es esta:

- un desarrollador debe poder empezar rapido con su numero actual, incluso si
  es un numero personal o de un negocio pequeno;
- debe poder consumir desde el dia uno una API simple basada en un simulador,
  sin contratar todavia con Meta;
- debe poder validar un prototipo, MVP o producto pequeno con friccion minima;
- debe poder escalar luego hacia capacidades mas avanzadas dentro de la misma
  plataforma;
- y, si mas adelante decide pasar a una infraestructura oficial como Meta,
  Kapso u otra alternativa, la migracion no debe convertirse en una reescritura
  traumatica de su integracion base.

En otras palabras: el producto reduce la friccion inicial, acelera la validacion
de negocio y conserva una via de salida razonable hacia una integracion mas
formal en el futuro.

## Vision

La vision no es quedarse en un sandbox. La vision es crear una plataforma para
desarrollar aplicaciones conversacionales sobre numeros reales.

El sandbox v1 es solo la primera capa comercial. Encima de esa base, el producto
podra crecer hacia modulos como:

- chatbots;
- flujos de validacion;
- experiencias con botones y contenido interactivo;
- alertas y notificaciones;
- juegos y apps conversacionales;
- automatizaciones operativas para negocios.

La promesa debe mantenerse consistente: se empieza con un numero real conectado
a la plataforma y luego se construyen experiencias encima de ese canal.

A largo plazo, si la plataforma gana traccion y robustez, podria subir en la
cadena de valor e incorporar una capa mas oficial. En ese escenario, Kapso deja
de ser solo benchmark y pasa a ser competidor directo. Pero esa no es la apuesta
de v1.

## Que es y que no es

### Lo que el producto si es

- una herramienta para desarrolladores;
- una plataforma de arranque para ideas, prototipos y MVPs;
- un sandbox multitenant basado en simulador;
- una forma de usar numeros propios sin depender de Meta desde el primer dia;
- una base comercial para luego agregar bots, apps y automatizaciones.

### Lo que el producto no es en v1

- un partner oficial de Meta;
- una integracion oficial con la Cloud API de Meta;
- un reemplazo directo de Kapso en su capa actual;
- una suite enterprise de marketing, ventas y soporte;
- una plataforma generalista para todo caso de uso desde el dia uno.

## Alcance de v1

La v1 debe ser deliberadamente estrecha.

### Lo que si incluye

- registro de usuarios;
- autenticacion y dashboard web;
- soporte multitenant;
- capacidad para que un usuario registre uno o varios numeros;
- soporte explicito para numeros propios conectados por QR;
- vinculacion del numero mediante QR;
- provision de una API util para enviar y recibir mensajes a traves del
  simulador;
- credenciales por workspace o por aplicacion;
- configuracion de webhooks;
- observabilidad basica;
- pasarela de pago y planes.

### Lo que no debe intentar resolver todavia

- constructor visual de bots;
- motor complejo de workflows;
- marketplace de apps;
- sistema sofisticado de IA embebida;
- onboarding oficial hacia Meta;
- embedded signup de Meta;
- infraestructura oficial tipo BSP o tipo Kapso Platform;
- demasiadas features que rompan foco o retrasen la salida.

La v1 gana si resuelve bien el onboarding, el aislamiento por cliente, el uso
del canal y la monetizacion basica.

## Usuario inicial

La v1 debe optimizarse para este perfil:

- desarrolladores independientes;
- equipos pequenos construyendo MVPs;
- makers que quieren probar una idea con su numero actual;
- negocios pequenos con necesidad de una API antes de justificar Meta oficial;
- builders que quieren lanzar primero y formalizar despues.

No debe optimizarse primero para enterprise, grandes equipos de soporte o
clientes que ya decidieron operar sobre la capa oficial de Meta.

## Trayectoria del cliente

La trayectoria esperada del cliente es esta:

1. tiene una idea, necesidad operativa o pequeno caso de negocio;
2. conecta uno o varios numeros propios dentro de la plataforma;
3. integra rapido contra la API del simulador y valida uso real;
4. agrega luego modulos de mayor valor como bots, automatizaciones o apps;
5. cuando necesite una capa oficial o una escala distinta para el canal,
   evalua migrar esa capa hacia Meta, Kapso u otra solucion equivalente.

La clave estrategica es que el producto puede seguir reteniendo valor incluso si
el cliente migra la capa oficial del canal. La tesis de largo plazo no es solo
ser un paso transitorio, sino convertirse en la plataforma donde nacen y crecen
las aplicaciones conversacionales aunque el backend oficial del canal cambie con
el tiempo.

## Principios de producto

### 1. Time to first value

El usuario debe pasar de registro a primer mensaje real lo mas rapido posible.

En v1, eso importa mas que la completitud institucional de una integracion
oficial.

### 2. Multi-tenant desde el inicio

La separacion entre usuarios, workspaces, numeros y credenciales no puede ser un
parche posterior. Debe existir desde la arquitectura inicial.

### 3. Aislamiento por numero

Cada numero conectado es una unidad operativa sensible. Su sesion, credenciales,
estado y limites deben aislarse del resto.

### 4. Core del canal separado de features premium

La capa base de mensajeria y API no debe mezclarse con modulos premium como bots,
apps o automatizaciones. Eso permite evolucionar sin ensuciar el contrato base.

Tambien evita perder foco: primero el paso previo a Meta, despues la plataforma
ampliada.

### 5. Cobro desde el principio

No es un experimento tecnico. Es un producto para recaudar fondos y construir un
negocio. Billing y planes no son accesorios tardios.

## Modelo conceptual

La plataforma puede pensarse en dos planos.

### Control plane

Responsable de:

- cuentas de usuario;
- organizaciones o workspaces;
- numeros conectados;
- llaves API;
- webhooks configurados;
- planes y suscripciones;
- permisos y auditoria;
- dashboard de gestion.

### Runtime plane

Responsable de:

- ejecucion del runtime de canal por numero;
- sesion activa del numero;
- envio y recepcion de mensajes;
- entrega de eventos;
- persistencia operativa del canal;
- aislamiento, reinicio y recuperacion por numero.

Esta separacion es importante porque el producto no es solo una API. Tambien es
una plataforma operada, cobrable y segura.

## Arquitectura general en GCP

La arquitectura inicial puede apoyarse en Google Cloud Platform con esta forma
general:

- frontend web del producto en Cloud Run;
- API del control plane en Cloud Run;
- base de datos principal en Cloud SQL for PostgreSQL;
- autenticacion con Identity Platform o Firebase Auth;
- secretos en Secret Manager;
- almacenamiento de archivos y media en Cloud Storage;
- eventos asincronos con Pub/Sub;
- tareas de entrega y reintento con Cloud Tasks;
- observabilidad con Cloud Logging y Cloud Monitoring;
- billing externo con Stripe;
- runtime del canal desplegado de forma aislada por numero.

## Decision estructural importante

El runtime del canal no debe confundirse con el control plane.

La recomendacion inicial es:

- un control plane centralizado para usuarios, billing y configuracion;
- un runtime aislado por numero para el canal;
- una unidad operativa por numero que pueda reiniciarse, observarse y migrarse
  sin afectar a los demas.

En etapas tempranas, ese runtime aislado por numero podria vivir sobre Compute
Engine o una capa simple de contenedores. Si el producto crece, luego podria
evolucionar a una orquestacion mas sofisticada.

## Modelo comercial inicial

La monetizacion inicial puede apoyarse en una estructura simple:

- plan base por numero conectado;
- limites por volumen de mensajes o eventos;
- niveles por cantidad de numeros o workspaces;
- addons futuros para bots, automatizaciones o apps.

La v1 debe cobrar por resolver el acceso y operacion del canal, no por prometer
todo el roadmap desde el primer dia.

La tesis comercial inicial es simple: cobrar por reducir meses de friccion a
dias u horas para gente que aun no necesita la capa oficial de Meta.

## Riesgos principales

- complejidad operativa del canal en produccion;
- aislamiento insuficiente entre tenants;
- mezclar demasiado pronto sandbox y plataforma completa;
- sobredisenar la v1;
- depender de una promesa comercial demasiado amplia antes de validar el uso
  real.

## Definicion de exito para v1

La v1 sera exitosa si logra esto:

- un desarrollador puede registrarse y conectar un numero sin friccion excesiva;
- puede obtener credenciales y configurar un webhook;
- puede enviar y recibir mensajes desde una API clara;
- puede pagar por el servicio;
- puede operar varios numeros dentro de la misma cuenta o workspace;
- entiende con claridad que esta usando una capa previa a Meta oficial, no una
  promesa engañosa de integracion oficial;
- la plataforma queda lista para expandirse hacia modulos de aplicaciones
  conversacionales.

## Horizonte competitivo

Kapso debe usarse como benchmark continuo para entender hacia donde evoluciona la
categoria:

- hoy es un ejemplo de la capa que viene despues de nosotros;
- manana podria ser un competidor mas directo si decidimos subir hacia una capa
  oficial;
- por ahora, su existencia valida que esta categoria puede crecer desde API para
  developers hacia plataforma completa.

La lectura estrategica correcta es esta: no empezar intentando ser Kapso antes
de tiempo, pero tampoco disenar una marca o arquitectura que nos impida competir
con algo asi en el futuro.

## Criterio para el nombre

El nombre comercial debe cumplir estas condiciones:

- sonar a producto serio, no a libreria tecnica;
- ser semantico y significativo;
- permitir expansion mas alla del sandbox;
- no atarse a una sola feature;
- no depender de las marcas Meta o WhatsApp.

Debe ser un nombre capaz de vivir tanto en la etapa de sandbox como en la etapa
de plataforma para aplicaciones conversacionales.