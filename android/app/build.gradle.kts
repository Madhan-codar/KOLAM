import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The web app lives at the repository root; it is copied into the APK assets
// at build time so there is only one source of truth for the HTML/CSS/JS.
val webRoot = rootProject.projectDir.parentFile
val generatedWebAssets = layout.buildDirectory.dir("generated/webassets")

val copyWebAssets by tasks.registering(Copy::class) {
    from(webRoot) {
        include("index.html", "manifest.json", "css/**", "js/**", "icons/**")
    }
    into(generatedWebAssets.map { it.dir("www") })
}

val appVersionName = (project.findProperty("appVersionName") as String?)
    ?: (project.findProperty("kolam.versionName") as String?)
    ?: "2.0.0"

fun versionCodeOf(name: String): Int {
    val parts = name.trim().removePrefix("v").substringBefore("-").split(".")
        .map { it.toIntOrNull() ?: 0 }
    val major = parts.getOrElse(0) { 0 }
    val minor = parts.getOrElse(1) { 0 }
    val patch = parts.getOrElse(2) { 0 }
    return major * 10000 + minor * 100 + patch
}

android {
    namespace = "com.kolam.studio"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.kolam.studio"
        minSdk = 24
        targetSdk = 35
        versionCode = versionCodeOf(appVersionName)
        versionName = appVersionName

        val updateApiUrl = (project.findProperty("updateApiUrl") as String?)
            ?: "https://api.github.com/repos/Madhan-codar/KOLAM/releases/latest"
        buildConfigField("String", "UPDATE_API_URL", "\"$updateApiUrl\"")
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = true
    }

    sourceSets["main"].assets.srcDir(generatedWebAssets)
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

tasks.named("preBuild") {
    dependsOn(copyWebAssets)
}

dependencies {
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.webkit:webkit:1.14.0")
}
