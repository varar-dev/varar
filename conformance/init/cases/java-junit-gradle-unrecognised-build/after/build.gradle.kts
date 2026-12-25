buildscript {
    repositories {
        mavenCentral()
    }
    dependencies {
        classpath("com.example:build-logic:1.0.0")
    }
}

plugins {
    java
}

dependencies {
    testImplementation("org.testng:testng:7.11.0")
}

tasks.test {
    useTestNG()
}
