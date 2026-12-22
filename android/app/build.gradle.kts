plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// A release must use the personal signing host. Never substitute a CI runner key.
if (System.getenv("GITHUB_REF_TYPE") == "tag") {
    error("Build a draft with workflow_dispatch and sign it before publication.")
}

android {
    namespace = "io.meshport.app"
    compileSdk = 35

    defaultConfig {
        // One stable ID across test and release builds.
        applicationId = "io.meshport.app.astra"
        manifestPlaceholders["clientLabel"] = "Meshport Astra"
        minSdk = 24
        targetSdk = 35
        versionCode = (System.getenv("VERSION_CODE") ?: "1").toInt()
        versionName = System.getenv("VERSION_NAME") ?: "1.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = null
        }
    }

    splits {
        abi {
            isEnable = true
            reset()
            include("arm64-v8a", "armeabi-v7a", "x86_64")
            isUniversalApk = true
        }
    }

    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    // Built by: gomobile bind -target=android/arm64,android/arm,android/amd64 -androidapi 24 -o app/libs/meshcore.aar ./mobile/meshcore
    implementation(files("libs/meshcore.aar"))
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
}
