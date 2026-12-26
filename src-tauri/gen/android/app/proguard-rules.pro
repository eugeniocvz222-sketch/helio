# Mantener plugin Tauri y servicio de medios para R8/ProGuard
-keep class com.reproductor.app.ReproductorPlugin { *; }
-keep class com.reproductor.app.PlaybackService { *; }
-keep @app.tauri.annotation.InvokeArg class com.reproductor.app.** { *; }
-keep @app.tauri.annotation.TauriPlugin class com.reproductor.app.** { *; }
-keepclassmembers class com.reproductor.app.** {
    @app.tauri.annotation.Command *;
    @app.tauri.annotation.ActivityCallback *;
    @app.tauri.annotation.PermissionCallback *;
}
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
