# 📦 SuminiApp — Sistema Integral de Compras, Depósito y Turnos de Entrega

**SuminiApp** es una plataforma web B2B de gestión logística y cadena de suministro diseñada para digitalizar la emisión de órdenes de compra, la recepción de mercadería, el control de inventario en depósito y la coordinación de turnos con proveedores mediante un portal de autoservicio sin contraseñas[cite: 24].

---

## 🏛️ Arquitectura del Sistema

El proyecto sigue una arquitectura desacoplada estructurada en un monorepositorio con cliente y servidor independientes[cite: 38]:

- **`/frontend`:** Single Page Application (SPA) desarrollada con **React 19**, **Vite 8**, **Tailwind CSS v4** y **React Router v7**, con vistas diferenciadas para operarios internos y proveedores externos[cite: 29, 37].
- **`/backend`:** API RESTful modular construida con **Node.js** y **Express 5**, conectada a **Supabase (PostgreSQL)** con control de acceso basado en roles dinámico (RBAC)[cite: 24, 25, 27].

---

## 🚀 Funcionalidades Principales

### 1. Gestión Operativa & Circuito de Compras
- **Administración de Proveedores y Catálogo:** ABM completo de productos, unidades de medida y asignación de artículos comercializados por cada proveedor (`GestionCatalogos.jsx`, `BuscadorProducto.jsx`)[cite: 24, 38].
- **Órdenes de Compra:** Generación y edición modal de órdenes con control de fechas límite de entrega, detalle de ítems y seguimiento de ciclo de vida (`ModalNuevaOC.jsx`, `ModalEditarOC.jsx`, `EstadoBadge.jsx`)[cite: 24, 38].

### 2. Portal Público de Proveedores (Sin Fricción)
- Acceso seguro mediante tokens criptográficos únicos (`/agendar/:token`), permitiendo al transportista o proveedor consultar la orden asignada y reservar muelle sin necesidad de credenciales de usuario (`AgendarTurno.jsx`)[cite: 24, 37, 38].
- Validación interactiva de datos de chofer y patente del vehículo[cite: 24].

### 3. Motor de Agendamiento y Cupos en Muelle
- Configuración granular de disponibilidad operativa por día de la semana (`ConfigDisponibilidad.jsx`)[cite: 24, 38].
- Visualización de turnos programados en calendario operativo (`VistaCalendario.jsx`)[cite: 24, 38].
- Control de cupos máximos por franja horaria para evitar saturación física de camiones en muelle[cite: 24].
- Restricción de capacidad máxima diaria y bloqueo de fechas pasadas[cite: 24].

### 4. Recepción de Mercadería y Control de Stock
- Circuito de recepción en almacén con soporte de entregas parciales y totales (`ModalRecepcion.jsx`)[cite: 24, 38].
- Conciliación de cantidades solicitadas vs. recibidas con actualización atómica de stock en tiempo real[cite: 24].

### 5. Seguridad & RBAC Dinámico
- Autenticación mediante Supabase Auth (`Login.jsx`)[cite: 24, 38].
- Matriz de permisos consultada dinámicamente en base de datos (`rol_permisos`), permitiendo crear roles a medida y asignar acceso granular a cada módulo (`UsuariosABM.jsx`)[cite: 24, 38].

---

## 🛠️ Stack Tecnológico

### Frontend
- **Framework & Core:** [React 19](https://react.dev/) + React DOM 19[cite: 29]
- **Bundler:** [Vite 8](https://vite.dev/)[cite: 29]
- **Estilos:** [Tailwind CSS v4](https://tailwindcss.com/) + Lucide React[cite: 29]
- **Navegación:** React Router DOM (v7)[cite: 29]
- **Cliente HTTP:** Axios[cite: 29]
- **Despliegue:** [Vercel](https://vercel.com/) (configurado con `vercel.json` para SPA)[cite: 32, 38]

### Backend
- **Entorno:** Node.js (ES Modules)[cite: 24, 27]
- **Framework Web:** Express.js 5[cite: 24, 26]
- **Base de Datos & Auth:** [Supabase (PostgreSQL)](https://supabase.com/) vía `@supabase/supabase-js` (Service Role Key)[cite: 24, 25, 26]
- **Criptografía & Utilidades:** Crypto nativo, CORS, Dotenv[cite: 24, 26]

---

## 📁 Estructura del Repositorio

```text
├── backend/
│   ├── src/
│   │   ├── index.js                  # Servidor Express, rutas y lógica RBAC
│   │   └── supabase.js               # Cliente administrativo de Supabase
│   ├── .env
│   ├── .gitignore
│   └── package.json
├── frontend/
│   ├── public/                       # Favicon y assets estáticos
│   ├── src/
│   │   ├── assets/                   # Gráficos y logos
│   │   ├── components/               # Modales, ABMs, badges y vistas
│   │   │   ├── BuscadorProducto.jsx
│   │   │   ├── ConfigDisponibilidad.jsx
│   │   │   ├── EstadoBadge.jsx
│   │   │   ├── GestionCatalogos.jsx
│   │   │   ├── Login.jsx
│   │   │   ├── ModalEditarOC.jsx
│   │   │   ├── ModalNuevaOC.jsx
│   │   │   ├── ModalRecepcion.jsx
│   │   │   ├── UsuariosABM.jsx
│   │   │   └── VistaCalendario.jsx
│   │   ├── pages/                    # Vistas principales (Portal Proveedor)
│   │   │   └── AgendarTurno.jsx
│   │   ├── services/
│   │   │   └── api.js                # Cliente HTTP Axios configurado
│   │   ├── App.jsx                   # Dashboard operativo principal
│   │   ├── index.css                 # Configuración de estilos globales
│   │   └── main.jsx                  # Configuración de enrutador
│   ├── .env
│   ├── .gitignore
│   ├── vercel.json                   # Reglas de reescritura de URLs para SPA
│   ├── vite.config.js
│   └── package.json
└── README.md
