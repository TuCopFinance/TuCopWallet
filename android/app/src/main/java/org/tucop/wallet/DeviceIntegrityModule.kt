package org.tucop.wallet

import android.annotation.SuppressLint
import android.provider.Settings
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.StandardIntegrityException
import com.google.android.play.core.integrity.StandardIntegrityManager
import com.google.android.play.core.integrity.model.StandardIntegrityErrorCode

// Play Integrity, standard requests. Used by src/deviceAttestation/native.ts.
class DeviceIntegrityModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {

    private val manager: StandardIntegrityManager by lazy {
        IntegrityManagerFactory.createStandard(context.applicationContext)
    }

    @Volatile
    private var provider: StandardIntegrityManager.StandardIntegrityTokenProvider? = null

    override fun getName(): String = "DeviceIntegrity"

    // Different for each app signing key and user of the phone; survives a
    // reinstall and changes on a factory reset.
    @SuppressLint("HardwareIds")
    @ReactMethod
    fun getDeviceId(promise: Promise) {
        val id = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
        if (id.isNullOrEmpty()) {
            promise.reject("no_device_id", "ANDROID_ID is empty")
        } else {
            promise.resolve(id)
        }
    }

    @ReactMethod
    fun requestToken(requestHash: String, cloudProjectNumber: String, promise: Promise) {
        val project = cloudProjectNumber.toLongOrNull()
        if (project == null) {
            promise.reject("bad_project_number", "The Google Cloud project number is not a number")
            return
        }
        val ready = provider
        if (ready == null) {
            prepareAndRequest(project, requestHash, promise)
            return
        }
        request(ready, requestHash)
            .addOnSuccessListener { promise.resolve(it.token()) }
            .addOnFailureListener { error ->
                // The prepared provider expires after some hours.
                val code = (error as? StandardIntegrityException)?.errorCode
                if (code == StandardIntegrityErrorCode.INTEGRITY_TOKEN_PROVIDER_INVALID) {
                    provider = null
                    prepareAndRequest(project, requestHash, promise)
                } else {
                    reject(promise, error)
                }
            }
    }

    private fun prepareAndRequest(project: Long, requestHash: String, promise: Promise) {
        manager
            .prepareIntegrityToken(
                StandardIntegrityManager.PrepareIntegrityTokenRequest.builder()
                    .setCloudProjectNumber(project)
                    .build()
            )
            .addOnSuccessListener { prepared ->
                provider = prepared
                request(prepared, requestHash)
                    .addOnSuccessListener { promise.resolve(it.token()) }
                    .addOnFailureListener { reject(promise, it) }
            }
            .addOnFailureListener { reject(promise, it) }
    }

    private fun request(
        ready: StandardIntegrityManager.StandardIntegrityTokenProvider,
        requestHash: String
    ) = ready.request(
        StandardIntegrityManager.StandardIntegrityTokenRequest.builder()
            .setRequestHash(requestHash)
            .build()
    )

    private fun reject(promise: Promise, error: Exception) {
        val code = (error as? StandardIntegrityException)?.errorCode
        promise.reject(if (code == null) "integrity_failed" else "integrity_$code", error)
    }
}

class DeviceIntegrityPackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
        listOf(DeviceIntegrityModule(context))

    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
        emptyList()
}
