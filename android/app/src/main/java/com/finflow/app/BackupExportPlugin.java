package com.finflow.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import androidx.activity.result.ActivityResult;
import androidx.annotation.RequiresApi;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "BackupExport")
public class BackupExportPlugin extends Plugin {
    private static final String JSON_MIME_TYPE = "application/json";

    @PluginMethod
    public void saveJson(PluginCall call) {
        String fileName = call.getString("fileName");
        String json = call.getString("json");
        if (fileName == null || !fileName.matches("[A-Za-z0-9_.-]+\\.json") || json == null || json.isEmpty()) {
            call.reject("Invalid backup name or contents.");
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            saveToDownloads(call, fileName, json);
            return;
        }

        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(JSON_MIME_TYPE)
            .putExtra(Intent.EXTRA_TITLE, fileName)
            .putExtra(DocumentsContract.EXTRA_INITIAL_URI,
                DocumentsContract.buildRootUri("com.android.providers.downloads.documents", "downloads"));
        try {
            startActivityForResult(call, intent, "documentChosen");
        } catch (ActivityNotFoundException | SecurityException error) {
            call.reject("No document picker is available.");
        }
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    private void saveToDownloads(PluginCall call, String fileName, String json) {
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues entry = new ContentValues();
        entry.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
        entry.put(MediaStore.Downloads.MIME_TYPE, JSON_MIME_TYPE);
        entry.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        entry.put(MediaStore.Downloads.IS_PENDING, 1);

        Uri file = null;
        try {
            file = resolver.insert(MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), entry);
            if (file == null) throw new IOException("Download entry was not created.");
            writeJson(resolver, file, json);
            entry.clear();
            entry.put(MediaStore.Downloads.IS_PENDING, 0);
            if (resolver.update(file, entry, null, null) != 1) throw new IOException("Download entry was not published.");
        } catch (IOException | RuntimeException error) {
            if (file != null) {
                try {
                    resolver.delete(file, null, null);
                } catch (RuntimeException ignored) {
                    // The unpublished entry stays hidden if cleanup fails.
                }
            }
            call.reject("Could not save the backup to Downloads.");
            return;
        }
        call.resolve(new JSObject().put("saved", true).put("inDownloads", true));
    }

    @ActivityCallback
    private void documentChosen(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() == Activity.RESULT_CANCELED) {
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        Intent data = result.getData();
        Uri file = data == null ? null : data.getData();
        if (result.getResultCode() != Activity.RESULT_OK || file == null) {
            call.reject("No backup destination was selected.");
            return;
        }
        execute(() -> {
            try {
                writeJson(getContext().getContentResolver(), file, call.getString("json"));
                call.resolve(new JSObject().put("saved", true));
            } catch (IOException | RuntimeException error) {
                call.reject("Could not write the backup.");
            }
        });
    }

    private static void writeJson(ContentResolver resolver, Uri file, String json) throws IOException {
        try (OutputStream output = resolver.openOutputStream(file, "w")) {
            if (output == null) throw new IOException("Could not open backup destination.");
            output.write(json.getBytes(StandardCharsets.UTF_8));
        }
    }
}
