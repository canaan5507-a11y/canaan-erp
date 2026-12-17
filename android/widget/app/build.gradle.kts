plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
// 버전: GitHub Actions 실행 번호 (없으면 1)
val runNo = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()
android {
    namespace = "kr.canaan.erpwidget"
    compileSdk = 34
    defaultConfig {
        applicationId = "kr.canaan.erpwidget"
        minSdk = 26
        targetSdk = 34
        versionCode = runNo
        versionName = "1.0.$runNo"
    }
    // 서명: GitHub 비밀값(ERP_WIDGET_KEYSTORE, ERP_WIDGET_KEYSTORE_PASS)이 있으면 그 키, 없으면 임시(debug) 키
    val ks = System.getenv("ERP_KEYSTORE_FILE")
    val useSecret = ks != null && file(ks).exists()
    signingConfigs {
        if (useSecret) create("rel") {
            storeFile = file(ks!!)
            storePassword = System.getenv("ERP_KEYSTORE_PASS")
            keyAlias = "erp"
            keyPassword = System.getenv("ERP_KEYSTORE_PASS")
        }
    }
    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("rel") ?: signingConfigs.getByName("debug")
        }
    }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}
