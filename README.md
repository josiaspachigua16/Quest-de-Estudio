# Quest de Estudio

App para estudiar cualquier material: arrastrás un documento y se arma un camino de temas con fichas, exámenes por tema y examen de unidad. Cada persona tiene su cuenta y el avance privado, el material propio y las clases se guardan en la nube; el almacenamiento local funciona solamente como caché temporal. Incluye clases con código y ranking semanal con puntos y copas, y una IA integrada (Chispa) que ordena el material, redacta las preguntas y acompaña al estudiante.

Todo se despliega junto en Cloudflare (Workers) a partir de este repositorio:

- `public/`: la app (archivos estáticos).
- `worker/index.js`: servidor (cuentas, nube privada, clases) con un Durable Object con SQLite, e IA con Workers AI.
- `wrangler.jsonc`: configuración declarativa. No hay que configurar nada más.

Ver `LEEME.txt` para los pasos.
