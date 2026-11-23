# Quest de Estudio

App para estudiar cualquier material: arrastrás un documento y se arma un camino de temas con fichas, exámenes por tema y examen de unidad. Incluye clases con código y ranking semanal con puntos y copas, y una IA integrada que ordena el material y redacta las preguntas.

Todo se despliega junto en Cloudflare (Workers) a partir de este repositorio:

- `public/`: la app (archivos estáticos).
- `worker/index.js`: servidor de clases (Durable Object con SQLite) e IA (Workers AI).
- `wrangler.jsonc`: configuración declarativa. No hay que configurar nada más.

Ver `LEEME.txt` para los pasos.
