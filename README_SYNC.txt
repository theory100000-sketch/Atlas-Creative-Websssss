ATLAS CREATIVE - SINCRONIZACIÓN REAL ENTRE NAVEGADORES

Esta versión NO usa Google Login.
Usa correo + contraseña local y Firestore para compartir los datos entre Chrome, Opera, Vercel, etc.

Qué se sincroniza:
- Usuarios
- Webhook de Discord
- Proyectos
- Mensajes
- Facturas
- Archivos guardados en la web
- Tickets
- Auditoría

IMPORTANTE PARA QUE FUNCIONE:
1. En Firebase abre tu proyecto Atlas Creative.
2. Ve a Firestore Database y crea la base de datos.
3. En Reglas, para probar, pon temporalmente:

rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /atlas_portal/{document} {
      allow read, write: if true;
    }
  }
}

4. Publica las reglas.
5. Sube esta web a Vercel o ábrela con Live Server.

Aviso: esas reglas son solo para pruebas. Para una web real hay que hacer backend y seguridad por usuarios.
