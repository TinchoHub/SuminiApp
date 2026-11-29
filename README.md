# SuminiApp — Gestión de Compras, Turnos y Control de Depósito

Sistema integral para la administración de **Órdenes de Compra (OC)**, **agendamiento de turnos de entrega** mediante un portal público para proveedores, **control de recepciones con impacto en stock** y **gestión dinámica de roles y permisos (RBAC)**.

**Demo en vivo:** [https://sumini-app.vercel.app/](https://sumini-app.vercel.app/)

![Vista principal de SuminiApp — Consola de Órdenes de Compra](./docs/preview.png)

---

## Características principales

- **Gestión de Órdenes de Compra:** Creación, edición con preservación de cantidades ya recibidas, búsqueda por N° de OC / proveedor / SKU, filtros combinables por estado y rango de fechas, paginación y **anulación lógica** con liberación automática de turnos.
- **Portal Público de Proveedores (`/agendar/:token`):** Enlace único protegido por `token_acceso` para que cada proveedor consulte el detalle de su OC, visualice **disponibilidad horaria en tiempo real** según los cupos del depósito, agende o reprograme su entrega e informe patente y chofer.
- **Calendario Semanal de Turnos:** Grilla semanal ordenada cronológicamente, con filtrado por patente/OC/proveedor, carga acotada por rango semanal y confirmación directa de turnos desde el detalle.
- **Recepción de Mercadería y Stock:** Soporte para entregas parciales y totales, registro de **N° de remito** y observaciones, actualización de stock en catálogo e **historial de recepciones** por OC.
- **Catálogos de Proveedores y Productos:** ABM de proveedores (con asociación de insumos que comercializan) y productos/SKUs con consulta de stock actual y filtrado rápido.
- **Horarios y Cupos Configurables:** Definición de días hábiles, franjas horarias y capacidad máxima de descarga por hora.
- **Seguridad y RBAC Dinámico:** Autenticación con Supabase Auth (Bearer JWT), administración de usuarios, creación de roles personalizados y matriz de permisos por módulo.

---

## Ciclo de vida de una Orden de Compra

```mermaid
flowchart LR
    A[PENDIENTE_TURNO] -->|Proveedor agenda en portal| B[TURNO_SOLICITADO]
    B -->|Depósito confirma| C[TURNO_CONFIRMADO]
    C -->|Ingreso parcial| D[ENTREGADO_PARCIAL]
    D -->|Ingreso restante| E[ENTREGADO_TOTAL]
    C -->|Ingreso completo| E
    A -.->|Anulación| X[ANULADA]
    B -.->|Anulación| X
    C -.->|Anulación| X
    D -.->|Anulación| X
```

---

## Stack tecnológico

| Capa | Tecnologías |
| :--- | :--- |
| **Frontend** | React 19, Vite 8, React Router 7, Axios, Supabase JS, CSS Design Tokens, Native `<dialog>` & Popover API, `Temporal` (con polyfills condicionales) |
| **Backend** | Node.js (ESM), Express 4, Supabase JS (Service Role), Zod, Helmet, CORS, `express-rate-limit` |
| **Base de Datos & Auth** | Supabase (PostgreSQL + Auth + funciones RPC transaccionales) |
| **Testing & Calidad** | Vitest, Supertest, ESLint 10 |

---

## Estructura del proyecto

```text
SuminiApp/
├── backend/
│   ├── src/
│   │   ├── constants/        # Estados canónicos y normalización de OCs
│   │   ├── middlewares/      # Autenticación Bearer JWT y verificación RBAC
│   │   ├── routes/           # Routers modulares (ordenes, portal, catalogos, disponibilidad, usuarios, roles)
│   │   ├── utils/            # Fechas con zona horaria IANA, validadores Zod y manejo de errores
│   │   ├── app.js            # Factoría de la aplicación Express (seguridad, CORS, rate limit)
│   │   ├── index.js          # Punto de entrada del servidor HTTP
│   │   └── supabase.js       # Cliente único de Supabase
│   ├── tests/                # Tests unitarios y de integración (Vitest + Supertest)
│   └── .env.example
├── frontend/
│   ├── public/
│   ├── src/
│   │   ├── components/       # Modales nativos <dialog>, toasts, calendario, catálogos, ABM, login
│   │   ├── pages/            # Portal público de agendamiento (AgendarTurno)
│   │   ├── services/         # Cliente Axios con interceptores JWT/401 y endpoints
│   │   ├── styles/           # Sistema de diseño y tokens CSS centralizados (theme.css)
│   │   ├── utils/            # Helpers de calendario sin drift horario (Temporal)
│   │   ├── App.jsx           # Shell principal y rutas autenticadas
│   │   └── main.jsx          # Bootstrap con polyfills condicionales y Router
│   ├── vercel.json           # Rewrites SPA para despliegue en Vercel
│   └── .env.example
└── supabase/
    └── migrations/
        └── 001_schema_and_rpcs.sql  # Tabla recepciones, índices y RPCs atómicas de stock/recepción
```

---

## Instalación y ejecución local

### 1. Requisitos previos
- **Node.js** 20 o superior
- **npm** 10 o superior
- Un proyecto activo en **Supabase**

### 2. Configurar variables de entorno

Copiá los archivos de ejemplo y completá tus credenciales:

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

**Variables del backend (`backend/.env`):**

| Variable | Descripción | Ejemplo |
| :--- | :--- | :--- |
| `PORT` | Puerto del servidor Express | `4000` |
| `SUPABASE_URL` | URL de tu proyecto Supabase | `https://xxxx.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Service Role Key (uso exclusivo en servidor) | `eyJ...` |
| `ALLOWED_ORIGINS` | Orígenes CORS permitidos separados por coma | `http://localhost:5173,https://sumini-app.vercel.app` |
| `APP_TIMEZONE` | Zona horaria IANA para validación de fechas y turnos | `America/Argentina/Buenos_Aires` |

**Variables del frontend (`frontend/.env`):**

| Variable | Descripción | Ejemplo |
| :--- | :--- | :--- |
| `VITE_SUPABASE_URL` | URL de tu proyecto Supabase | `https://xxxx.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | Clave pública `anon` de Supabase | `eyJ...` |
| `VITE_API_URL` | URL base del backend Express | `http://localhost:4000/api` |

### 3. Aplicar migración opcional en Supabase (recomendado)

Ejecutá el archivo [`supabase/migrations/001_schema_and_rpcs.sql`](./supabase/migrations/001_schema_and_rpcs.sql) en el **SQL Editor** de Supabase para habilitar:
- Tabla `recepciones` (historial de remitos e ingresos).
- Columnas de trazabilidad de recepción y anulación en `ordenes_compra`.
- Índices de consulta para turnos y detalles.
- Funciones RPC atómicas (`incrementar_stock_producto` y `registrar_recepcion_oc`) para evitar condiciones de carrera en el stock.

### 4. Instalar dependencias y levantar en desarrollo

```bash
# Terminal 1 — Backend
cd backend
npm install
npm run dev

# Terminal 2 — Frontend
cd frontend
npm install
npm run dev
```

La consola queda disponible en `http://localhost:5173` y la API en `http://localhost:4000/api`.

---

## Endpoints principales de la API

| Módulo | Rutas | Seguridad |
| :--- | :--- | :--- |
| **Salud** | `GET /api/health` | Pública |
| **Órdenes de Compra** | `GET/POST /api/ordenes-compra`, `GET/PUT/DELETE /api/ordenes-compra/:id`, `PUT /:id/anular`, `PUT /:id/confirmar-turno`, `POST /:id/recibir`, `GET /:id/recepciones` | JWT + RBAC (`ORDENES_VER`, `ORDENES_CREAR`, `TURNO_CONFIRMAR`, `RECEPCION_MERCADERIA`) |
| **Catálogos** | `GET/POST /api/proveedores`, `PUT /api/proveedores/:id`, `GET /api/proveedores/:id/productos`, `GET/POST /api/productos`, `PUT /api/productos/:id` | JWT (`CATALOGOS_GESTION` para escritura) |
| **Turnos y Cupos** | `GET/PUT /api/configuracion-disponibilidad`, `GET /api/turnos/calendario?desde=&hasta=` | JWT + RBAC (`CONFIGURACION_CUPOS`, `ORDENES_VER`) |
| **Portal Proveedores** | `GET /api/portal/validar-token/:token`, `POST /api/portal/agendar-turno`, `GET /api/public/configuracion-disponibilidad`, `GET /api/public/disponibilidad-horaria?fecha=` | Rate limit + validación de `token_acceso` |
| **Usuarios y Roles** | `GET/POST/PUT/DELETE /api/usuarios`, `GET/POST /api/roles`, `PUT /api/roles/:id/permisos` | JWT + RBAC (`USUARIOS_ABM`) |

---

## Scripts de calidad y verificación

```bash
# Tests automatizados de backend (seguridad, RBAC, portal y fechas)
cd backend && npm test

# Linting y build de producción del frontend
cd frontend && npm run lint && npm run build
```

---

## Despliegue

- **Frontend (producción):** Desplegado en Vercel en [https://sumini-app.vercel.app/](https://sumini-app.vercel.app/) (incluye `frontend/vercel.json` con rewrite SPA para todas las rutas, incluido `/agendar/:token`). Configurar las variables `VITE_*` en el panel de Vercel.
- **Backend:** Compatible con cualquier plataforma Node.js (Render, Railway, Fly.io, VPS). Recordar definir `ALLOWED_ORIGINS` con el dominio productivo del frontend (`https://sumini-app.vercel.app`) y `APP_TIMEZONE` según la sede operativa.

---

## Credenciales de prueba (entorno demo)

> Solo para entornos de desarrollo/pruebas en [https://sumini-app.vercel.app/](https://sumini-app.vercel.app/). No utilizar en producción.

- **Usuario:** `usuario@prueba.com`
- **Contraseña:** `prueba123`
