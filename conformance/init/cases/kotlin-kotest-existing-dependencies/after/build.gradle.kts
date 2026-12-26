plugins {
    kotlin("jvm") version "2.5.0"
}

repositories {
    mavenCentral()
}

dependencies {
    testImplementation("io.kotest:kotest-runner-junit5:6.1.0")
    testImplementation("dev.varar:kotlin:1.2.3")
    testImplementation("dev.varar:kotest:1.2.3")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher:6.1.3")
}

tasks.test {
    useJUnitPlatform()
}

tasks.test {
    // The oaths, the config and the drift baseline are inputs of a Varar run, but
    // none of them is on the test classpath. Without this the task is UP-TO-DATE
    // after you edit an oath, and the suite never re-runs.
    inputs.files(fileTree("varar") { include("**/*.md") })
        .withPropertyName("vararOaths")
        .withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.file("varar.config.json")
        .withPropertyName("vararConfig")
        .withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.files("varar.lock")
        .withPropertyName("vararBaseline")
        .withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.property("vararUpdate", providers.environmentVariable("VARAR_UPDATE").orElse(""))
    inputs.property("vararGroup", providers.environmentVariable("VARAR_GROUP").orElse(""))
    // The run rewrites varar.lock, so a cached PASS could hide real drift.
    outputs.cacheIf { false }
}
