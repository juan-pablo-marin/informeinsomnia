# Requirements Document

## Introduction

El **API Status Tracker** es una aplicación web cliente (sin backend) que permite al equipo de QA visualizar todos los endpoints de una colección exportada desde Insomnia y registrar el estado de funcionamiento de cada endpoint en dos entornos de prueba: **producción** y **local**. La colección se obtiene mediante exportación manual desde Insomnia (formato JSON), porque el equipo solo dispone de acceso de invitado a la colección compartida y no puede automatizar la sincronización con la cuenta dueña. Los estados, notas y metadatos del QA se persisten localmente en el navegador y pueden exportarse e importarse como archivos JSON para compartirse con el equipo. La interfaz está diseñada para QAs sin conocimientos técnicos avanzados.

---

## Glossary

- **API_Status_Tracker**: La aplicación web cliente descrita en este documento.
- **Coleccion**: Archivo exportado desde Insomnia, en formato JSON Insomnia Export v4, que contiene grupos de peticiones HTTP organizadas en carpetas.
- **Endpoint**: Una entrada individual dentro de la Coleccion que representa una petición HTTP, definida al menos por método, URL y nombre.
- **Endpoint_ID**: Identificador estable que el API_Status_Tracker asigna a cada Endpoint para asociarlo con sus Estados a lo largo del tiempo.
- **Estado**: Valor de funcionamiento que el QA asigna a un Endpoint en un Entorno_Tracking. Toma uno de tres valores: `funcionando`, `fallando` o `parcial`.
- **Entorno_Tracking**: Contexto de prueba para el cual el QA registra Estados. Los Entornos_Tracking soportados son `produccion` y `local`. Este término reemplaza a "entorno" para evitar confusión con las "environments" de Insomnia.
- **Insomnia_Environment**: Bloque de variables de entorno definido dentro de la Coleccion por Insomnia. NO es un Entorno_Tracking.
- **Importador_Coleccion**: Módulo del API_Status_Tracker responsable de leer y parsear el archivo de Coleccion.
- **Importador_Estados**: Módulo del API_Status_Tracker responsable de leer un archivo JSON de Estados previamente exportado.
- **Tablero**: Vista principal del API_Status_Tracker que muestra todos los Endpoints con sus Estados por Entorno_Tracking.
- **QA**: Miembro del equipo de aseguramiento de calidad que usa el API_Status_Tracker para registrar Estados.
- **Persistencia_Local**: Mecanismo de almacenamiento de los Estados en el navegador del QA (localStorage del navegador).
- **Reporte**: Archivo derivado de los Estados actuales destinado a compartirse con el equipo (formato CSV o JSON).
- **Dato_Sensible**: Cualquier campo de la Coleccion que pueda contener credenciales, tokens, contraseñas o claves API (por ejemplo, valores de cabeceras `Authorization`, variables de Insomnia_Environment marcadas como secretas o cuyos nombres contengan `token`, `key`, `secret`, `password`, `auth`).

---

## Requirements

### Requirement 1: Modelo de operacion sin backend

**User Story:** Como QA con acceso de invitado a la coleccion compartida, quiero que la aplicacion funcione exportando manualmente la coleccion desde Insomnia, para no depender de credenciales del propietario ni de servicios externos.

#### Acceptance Criteria

1. THE API_Status_Tracker SHALL ejecutarse enteramente en el navegador del QA, sin backend propio para procesar peticiones ni para almacenar datos.
2. WHEN el QA acciona el control de carga de Coleccion en la interfaz del API_Status_Tracker y selecciona un archivo, THE Importador_Coleccion SHALL obtener la Coleccion exclusivamente a partir de ese archivo provisto por el QA.
3. WHILE dura la sesion del QA en el API_Status_Tracker, THE API_Status_Tracker SHALL operar sin invocar la API de Insomnia Cloud Sync ni servicios remotos de Insomnia.
4. THE API_Status_Tracker SHALL conservar todos los Estados y metadatos del QA en el navegador del QA, sobreviviendo recargas y reaperturas del navegador hasta que el QA los elimine explicitamente.
5. WHEN el QA exporta archivos de Coleccion o de Estados, THE API_Status_Tracker SHALL generar el archivo localmente en el navegador sin enviar su contenido a servidores externos.
6. WHEN el QA importa archivos de Coleccion o de Estados, THE API_Status_Tracker SHALL leer y procesar el archivo localmente en el navegador sin enviar su contenido a servidores externos.
7. IF el archivo seleccionado por el QA para importacion no puede ser leido o procesado localmente, THEN THE API_Status_Tracker SHALL rechazar el archivo, mostrar un mensaje indicando que la lectura local fallo y conservar el estado actual del Tablero y de los Estados sin modificacion.

---

### Requirement 2: Importacion de la Coleccion de Insomnia

**User Story:** Como QA, quiero importar una coleccion exportada manualmente desde Insomnia, para que la aplicacion muestre todos sus endpoints sin necesidad de ingresarlos manualmente.

#### Acceptance Criteria

1. THE Importador_Coleccion SHALL aceptar archivos en formato JSON exportados desde Insomnia v4 (Insomnia Export Format).
2. THE Importador_Coleccion SHALL aceptar archivos de Coleccion con tamaño de hasta 50 MB.
3. IF el archivo de Coleccion supera los 50 MB, THEN THE Importador_Coleccion SHALL rechazar la carga y mostrar el mensaje "El archivo supera el tamaño maximo permitido de 50 MB".
4. IF el archivo cargado no es un JSON sintacticamente valido, THEN THE Importador_Coleccion SHALL mostrar el mensaje "El archivo no es un JSON valido".
5. IF el archivo cargado es JSON valido pero no corresponde al formato Insomnia Export v4, THEN THE Importador_Coleccion SHALL mostrar el mensaje "El archivo no corresponde al formato de Insomnia v4".
6. WHEN el QA carga un archivo de Coleccion valido, THE Importador_Coleccion SHALL extraer cada Endpoint con su metodo HTTP, URL y nombre.
7. IF un Endpoint del archivo carece de metodo HTTP o de URL, THEN THE Importador_Coleccion SHALL omitirlo y registrar una advertencia visible que indique cuantos Endpoints fueron omitidos y la razon.
8. WHEN el archivo de Coleccion contiene carpetas anidadas, THE Importador_Coleccion SHALL preservar la estructura jerarquica de carpetas y Endpoints en su representacion interna.
9. IF el archivo de Coleccion no contiene ningun Endpoint extraible, THEN THE Importador_Coleccion SHALL mostrar el mensaje "No se encontraron endpoints en el archivo" y conservar los datos actuales del Tablero sin modificacion.
10. WHEN el QA carga una Coleccion mientras ya existe una Coleccion cargada, THE Importador_Coleccion SHALL mostrar un dialogo de confirmacion con las opciones "Reemplazar" y "Cancelar".
11. IF el QA selecciona "Cancelar" en el dialogo de reemplazo, THEN THE Importador_Coleccion SHALL conservar la Coleccion y los Estados actuales sin modificacion.
12. WHEN el Importador_Coleccion procesa un archivo de Coleccion valido, THE Importador_Coleccion SHALL producir, para cada Endpoint extraido, una representacion interna en la cual el numero de Endpoints, el metodo HTTP, la URL y el nombre coincidan con los del archivo fuente.

---

### Requirement 3: Identidad estable de Endpoints y reimportacion

**User Story:** Como QA, quiero que al reimportar una version actualizada de la coleccion no pierda los estados ya registrados de los endpoints que siguen existiendo, para no rehacer el trabajo cada vez que cambia la coleccion.

#### Acceptance Criteria

1. IF un Endpoint del archivo procesado por el Importador_Coleccion tiene un campo `_id` definido y no vacio, THEN THE Importador_Coleccion SHALL usar ese `_id` como Endpoint_ID.
2. IF un Endpoint del archivo carece de `_id` o presenta un `_id` con cadena vacia, THEN THE Importador_Coleccion SHALL generar el Endpoint_ID a partir de un hash determinista de su metodo HTTP, URL y ruta de carpetas, de forma que aplicar la generacion sobre las mismas entradas produzca siempre el mismo Endpoint_ID.
3. WHEN el QA reimporta una Coleccion y un Endpoint conserva el mismo Endpoint_ID que una version previa, THE API_Status_Tracker SHALL mantener los Estados, notas y marcas de tiempo previamente asociados a ese Endpoint_ID.
4. WHEN el QA reimporta una Coleccion y un Endpoint_ID previo no aparece en la nueva Coleccion, THE API_Status_Tracker SHALL marcar los Estados asociados como `huerfanos` y mostrarlos en una seccion separada "Endpoints retirados" en un plazo maximo de 2 segundos desde la finalizacion de la reimportacion.
5. WHILE existen Estados marcados como huerfanos, THE API_Status_Tracker SHALL ofrecer al QA dos acciones mutuamente exclusivas: "Eliminar estados huerfanos" y "Conservar estados huerfanos".
6. WHEN el QA selecciona "Eliminar estados huerfanos", THE API_Status_Tracker SHALL borrar de la Persistencia_Local todos los Estados marcados como huerfanos.
7. WHEN el Endpoint_ID de un Endpoint reimportado coincide con uno existente, THE API_Status_Tracker SHALL preservar Estados, notas y marcas de tiempo asociados aunque hayan cambiado el metodo HTTP, la URL o la ruta de carpetas del Endpoint.
8. WHEN el API_Status_Tracker preserva los datos asociados a un Endpoint_ID reimportado, THE API_Status_Tracker SHALL preservar Estados, notas y marcas de tiempo como una unidad atomica.
9. IF la preservacion atomica de Estados, notas o marcas de tiempo de un Endpoint_ID reimportado falla, THEN THE API_Status_Tracker SHALL revertir los cambios para ese Endpoint_ID y mostrar un mensaje indicando que no fue posible conservar los datos del endpoint reimportado.
10. WHEN el QA selecciona "Eliminar estados huerfanos", THE API_Status_Tracker SHALL mostrar un dialogo de confirmacion con los botones "Confirmar" y "Cancelar" antes de borrar cualquier dato.
11. WHEN el QA confirma la accion "Eliminar estados huerfanos", THE API_Status_Tracker SHALL mostrar al finalizar un mensaje con el conteo de Estados huerfanos eliminados.
12. WHEN el QA selecciona "Conservar estados huerfanos", THE API_Status_Tracker SHALL preservar los Estados huerfanos en la Persistencia_Local y mantenerlos visibles en la seccion "Endpoints retirados" en posteriores reimportaciones hasta que el QA los elimine explicitamente.

---

### Requirement 4: Visualizacion del Tablero de Endpoints

**User Story:** Como QA, quiero ver todos los endpoints de la coleccion en una tabla clara, para identificar rapidamente que endpoints existen y cual es su estado actual.

#### Acceptance Criteria

1. THE Tablero SHALL mostrar cada Endpoint con las columnas: nombre, metodo HTTP, URL, Estado en `produccion` y Estado en `local`.
2. WHEN la Coleccion contiene carpetas, THE Tablero SHALL agrupar los Endpoints bajo el nombre de su carpeta correspondiente como encabezado de seccion colapsable, mostrando cada seccion en estado expandido tras la carga inicial de la Coleccion.
3. THE Tablero SHALL representar el Estado `funcionando` con el indicador visual ✅.
4. THE Tablero SHALL representar el Estado `fallando` con el indicador visual ❌.
5. THE Tablero SHALL representar el Estado `parcial` con el indicador visual ⚠️.
6. WHILE un Endpoint no tiene Estado asignado en un Entorno_Tracking, THE Tablero SHALL mostrar el indicador neutro "—" para ese Endpoint en ese Entorno_Tracking.
7. WHILE no se ha cargado ninguna Coleccion, THE Tablero SHALL mostrar un mensaje de bienvenida con instrucciones de importacion, el formato aceptado (JSON Insomnia Export v4) y un boton con la etiqueta de texto "Importar coleccion".
8. WHEN el QA registra, modifica o elimina un Estado, THE Tablero SHALL actualizar el contador de resumen del total de Endpoints por Estado (`funcionando`, `fallando`, `parcial`, sin estado) para cada Entorno_Tracking en un plazo maximo de 200 ms tras finalizar el cambio.
9. WHEN el QA escribe texto en el campo de busqueda del Tablero, THE Tablero SHALL aceptar hasta 200 caracteres y SHALL filtrar los Endpoints visibles aplicando una coincidencia case-insensitive de subcadena entre el texto ingresado y el nombre, URL o metodo de cada Endpoint, completando la actualizacion del listado en un plazo maximo de 300 ms.
10. IF la busqueda no produce coincidencias, THEN THE Tablero SHALL mostrar el mensaje "No se encontraron endpoints que coincidan con la busqueda".
11. WHEN todos los Endpoints de un grupo de carpeta tienen Estado asignado en ambos Entornos_Tracking, THE Tablero SHALL mostrar en el encabezado de ese grupo un indicador de completitud compuesto por el icono ✓ acompañado del texto "Completo".
12. THE Tablero SHALL ser usable en pantallas de escritorio con resolucion minima de 1280x720 pixeles.
13. WHEN se carga una Coleccion valida que no contiene ningun Endpoint extraible, THE Tablero SHALL mostrar el mensaje "La coleccion cargada no contiene endpoints" junto con el control para importar una nueva Coleccion.

---

### Requirement 5: Registro de Estado por Entorno de Tracking

**User Story:** Como QA, quiero marcar el estado de cada endpoint en produccion y en local de forma independiente, para que el equipo tenga visibilidad del funcionamiento real en cada entorno.

#### Acceptance Criteria

1. WHEN el QA selecciona un Estado para un Endpoint en un Entorno_Tracking, THE API_Status_Tracker SHALL registrar ese Estado asociado unicamente al Endpoint_ID y al Entorno_Tracking seleccionado.
2. WHEN el QA cambia el Estado de un Endpoint en un Entorno_Tracking, THE API_Status_Tracker SHALL preservar sin cambios el Estado del mismo Endpoint en el otro Entorno_Tracking.
3. THE API_Status_Tracker SHALL permitir asignar uno de los tres valores `funcionando`, `fallando` o `parcial` como Estado para cada combinacion de Endpoint y Entorno_Tracking.
4. WHEN el QA cambia el Estado de un Endpoint, THE API_Status_Tracker SHALL actualizar el indicador visual correspondiente del Tablero en menos de 100 ms desde el clic, antes de que finalice la operacion de guardado.
5. WHEN el QA cambia el Estado de un Endpoint, THE API_Status_Tracker SHALL completar la actualizacion visual del Tablero en un plazo maximo de 500 ms y sin recargar la pagina.
6. IF la actualizacion visual del Tablero excede los 500 ms tras cambiar un Estado, THEN THE API_Status_Tracker SHALL cancelar la operacion de cambio y mostrar un mensaje indicando que el cambio de estado fue cancelado por exceder el tiempo permitido.
7. WHEN el QA abre el panel de detalle de un Endpoint, THE API_Status_Tracker SHALL permitir agregar o editar una nota de texto libre asociada a ese Endpoint y Entorno_Tracking, con un limite maximo de 500 caracteres.
8. WHEN el QA confirma el guardado de una nota cuyo contenido tiene 500 o menos caracteres, THE API_Status_Tracker SHALL persistir la nota en la Persistencia_Local asociada unicamente al Endpoint_ID y al Entorno_Tracking seleccionados.
9. IF el QA intenta guardar una nota con mas de 500 caracteres, THEN THE API_Status_Tracker SHALL rechazar el guardado, mostrar un mensaje indicando que la nota supera el limite de 500 caracteres y conservar sin modificacion la nota previamente guardada para esa combinacion de Endpoint_ID y Entorno_Tracking.
10. WHEN el QA registra o actualiza un Estado, THE API_Status_Tracker SHALL registrar la fecha y hora del cambio en formato UTC ISO 8601 para esa combinacion de Endpoint y Entorno_Tracking.
11. IF el guardado de un Estado falla, THEN THE API_Status_Tracker SHALL mostrar un mensaje de error indicando que el cambio no pudo guardarse y SHALL revertir el indicador visual, el Estado y el timestamp al valor previo al cambio.

---

### Requirement 6: Persistencia de los Estados

**User Story:** Como QA, quiero que los estados registrados se conserven entre sesiones, para no tener que volver a marcarlos cada vez que abro la aplicacion.

#### Acceptance Criteria

1. WHEN el QA registra o modifica un Estado, THE Persistencia_Local SHALL almacenar la totalidad de los Estados actuales en un plazo maximo de 300 ms y antes de devolver el control al QA.
2. WHEN el QA reabre o recarga el API_Status_Tracker, THE API_Status_Tracker SHALL cargar desde la Persistencia_Local todos los Estados previamente registrados y mostrarlos en el Tablero sin accion adicional del QA.
3. THE API_Status_Tracker SHALL ofrecer al QA un control "Exportar estados" que descargue un archivo JSON con todos los Estados actuales.
4. WHEN el QA usa el Importador_Estados con un archivo JSON de Estados previamente exportado, THE API_Status_Tracker SHALL reemplazar los Estados actuales en la Persistencia_Local con los Estados contenidos en el archivo.
5. IF el archivo proporcionado al Importador_Estados no es un JSON sintacticamente valido, THEN THE Importador_Estados SHALL rechazar la importacion, mostrar un mensaje indicando que el archivo de estados no es un JSON valido y conservar los Estados actuales sin modificacion.
6. IF el archivo JSON de Estados importado carece en alguna entrada de las claves `endpointId`, `environment` o `status`, THEN THE Importador_Estados SHALL rechazar la importacion, mostrar el mensaje "El archivo de estados no tiene el formato esperado" y conservar los Estados actuales sin modificacion.
7. WHEN el QA selecciona "Limpiar todos los estados", THE API_Status_Tracker SHALL mostrar un dialogo de confirmacion con el texto "Esta accion eliminara todos los estados registrados y no se puede deshacer" y los botones "Confirmar" y "Cancelar".
8. WHEN el QA selecciona "Confirmar" en el dialogo de limpieza, THE API_Status_Tracker SHALL eliminar de la Persistencia_Local todos los Estados.
9. WHEN el QA selecciona "Cancelar" en el dialogo de limpieza, THE API_Status_Tracker SHALL conservar los Estados actuales sin modificacion.
10. IF la Persistencia_Local no esta disponible o su cuota esta agotada, THEN THE API_Status_Tracker SHALL mostrar un banner fijo no descartable con texto descriptivo indicando que los Estados no se estan guardando y SHALL sugerir al QA exportar manualmente.
11. WHEN el QA exporta un archivo JSON de Estados y posteriormente lo importa con el Importador_Estados sin haber alterado el archivo, THE API_Status_Tracker SHALL producir un conjunto de Estados equivalente al original, entendiendo equivalencia como igualdad campo a campo en `endpointId`, `environment`, `status`, `nota` y `timestamp` para cada entrada (propiedad de round-trip).

---

### Requirement 7: Exportacion de Reportes

**User Story:** Como QA, quiero exportar un reporte del estado actual de todos los endpoints, para compartirlo con el equipo sin necesidad de acceso a la aplicacion.

#### Acceptance Criteria

1. WHEN el QA solicita exportar un Reporte en formato CSV, THE API_Status_Tracker SHALL generar un archivo CSV codificado en UTF-8 con las columnas: nombre del Endpoint, metodo HTTP, URL, Estado en `produccion`, Estado en `local`, nota y fecha del ultimo cambio en formato ISO 8601.
2. WHEN el QA solicita exportar un Reporte en formato JSON, THE API_Status_Tracker SHALL generar un archivo JSON estructurado con los mismos campos que el Reporte CSV y las fechas en formato ISO 8601.
3. THE API_Status_Tracker SHALL permitir al QA filtrar los Endpoints incluidos en el Reporte por Estado y por Entorno_Tracking antes de exportar.
4. WHEN el QA solicita exportar un Reporte en formato JSON, THE API_Status_Tracker SHALL incluir el Endpoint_ID de cada Endpoint para permitir el round-trip via Importador_Estados.
5. WHEN el QA exporta un Reporte en formato JSON e inmediatamente despues lo importa con el Importador_Estados sin haber alterado el archivo, THE API_Status_Tracker SHALL producir un conjunto de Estados equivalente al exportado, entendiendo equivalencia como coincidencia campo a campo en Endpoint_ID, Estado en `produccion`, Estado en `local`, nota y fecha del ultimo cambio (propiedad de round-trip).
6. WHEN el QA solicita exportar un Reporte, THE API_Status_Tracker SHALL completar la generacion y descarga del archivo en un plazo maximo de 10 segundos.
7. WHEN los filtros aplicados por el QA no coinciden con ningun Endpoint, THE API_Status_Tracker SHALL generar el archivo de Reporte sin abortar la exportacion: en formato CSV con unicamente la fila de cabeceras y en formato JSON con una lista vacia de entradas, y SHALL mostrar un mensaje informativo indicando que el Reporte no contiene endpoints debido a los filtros aplicados.
8. IF la generacion o la descarga del Reporte falla, THEN THE API_Status_Tracker SHALL eliminar cualquier archivo parcial generado en el navegador del QA, conservar los Estados y la Coleccion sin modificacion y mostrar un mensaje indicando que la exportacion fallo.

---

### Requirement 8: Manejo de datos sensibles

**User Story:** Como QA, quiero que los tokens y credenciales presentes en la coleccion no se expongan ni se guarden, para evitar fugas de informacion al compartir reportes o usar el navegador.

#### Acceptance Criteria

1. WHEN el Importador_Coleccion procesa un Endpoint, THE Importador_Coleccion SHALL extraer unicamente nombre, metodo HTTP, URL, ruta de carpetas y Endpoint_ID, descartando cualquier otro campo presente en el archivo.
2. WHEN el Importador_Coleccion construye la representacion interna de un Endpoint, THE Importador_Coleccion SHALL omitir cabeceras, cuerpos de peticion, parametros de autenticacion y bloques de Insomnia_Environment.
3. IF al construir la representacion interna no es posible omitir algun campo identificado como Dato_Sensible, THEN THE Importador_Coleccion SHALL cancelar la importacion, descartar la representacion interna parcial generada hasta ese punto y mostrar un mensaje indicando que la importacion se cancelo por presencia de datos sensibles que no pudieron ser excluidos.
4. WHILE el Tablero muestra valores derivados de la Coleccion, THE Tablero SHALL mostrar las URLs preservando la sintaxis textual original del archivo de Coleccion sin resolver, sustituir ni evaluar las variables de Insomnia_Environment referenciadas en ellas.
5. IF una URL contiene una referencia a una variable cuyo nombre, comparado de forma case-insensitive, contiene como subcadena alguno de los tokens `token`, `password`, `secret`, `key`, `auth`, `credential` o `bearer`, THEN THE Tablero SHALL mostrar esa variable como un marcador opaco con el texto "{{oculto}}" en lugar de su nombre original.
6. WHEN el API_Status_Tracker genera un Reporte exportable, THE API_Status_Tracker SHALL excluir cabeceras, cuerpos de peticion y bloques de Insomnia_Environment del archivo generado.
7. THE API_Status_Tracker SHALL excluir todo Dato_Sensible de localStorage, sessionStorage, cookies y de cualquier otra base de datos del cliente.

---

### Requirement 9: Accesibilidad e interfaz para QA no tecnico

**User Story:** Como QA sin conocimientos tecnicos avanzados, quiero una interfaz simple e intuitiva, para usar la aplicacion sin necesidad de capacitacion.

#### Acceptance Criteria

1. THE API_Status_Tracker SHALL operar en navegadores Chrome, Firefox y Edge en sus dos versiones estables mas recientes sin requerir plugins adicionales.
2. THE API_Status_Tracker SHALL operar sin requerir instalacion de software adicional ni configuracion de servidores por parte del QA.
3. WHEN el QA realiza una accion que modifica datos, THE API_Status_Tracker SHALL mostrar una indicacion visual del inicio de la accion en un plazo maximo de 100 ms desde la accion del QA y antes de que la accion finalice.
4. WHEN el QA realiza una accion que modifica datos, THE API_Status_Tracker SHALL completar la confirmacion visual del resultado en un plazo maximo de 500 ms tras finalizar la operacion.
5. THE API_Status_Tracker SHALL etiquetar cada control interactivo con texto descriptivo visible de al menos 3 caracteres, sin abreviaturas no estandar, que indique su funcion.
6. THE API_Status_Tracker SHALL permitir la navegacion con teclado entre todos los controles interactivos del Tablero.
7. THE API_Status_Tracker SHALL exponer atributos accesibles (rol, estado y etiqueta) en cada control interactivo conforme a WAI-ARIA 1.2.
8. WHILE un control interactivo del API_Status_Tracker tiene el foco de teclado, THE API_Status_Tracker SHALL mostrar un indicador de foco con relacion de contraste minima de 3:1 respecto al fondo adyacente, visible en todos los controles interactivos.
