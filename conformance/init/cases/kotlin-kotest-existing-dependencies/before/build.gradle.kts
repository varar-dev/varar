plugins {
    kotlin("jvm") version "2.5.0"
}

repositories {
    mavenCentral()
}

dependencies {
    testImplementation("io.kotest:kotest-runner-junit5:6.1.0")
}

tasks.test {
    useJUnitPlatform()
}
