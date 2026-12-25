plugins {
    kotlin("jvm") version "2.5.0"
}

repositories {
    mavenCentral()
}

dependencies {
    testImplementation(kotlin("test"))
    testImplementation("dev.varar:kotlin:1.2.3")
    testImplementation("dev.varar:junit:1.2.3")
    testImplementation(platform("org.junit:junit-bom:6.1.3"))
    testImplementation("org.junit.platform:junit-platform-suite")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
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
