# EMWaver IR service: a small persistent Java HTTP sidecar wrapping
# IrpTransmogrifier. INTERNAL-network only — never expose it publicly.
#
# Multi-stage: build the shaded fat jar with a full JDK+Maven, then ship only the
# jar on a slim JRE. The build stage RUNS THE TESTS (no -DskipTests) so CI is the
# first real compile + render/decode smoke test.

# ---- build stage -----------------------------------------------------------
FROM maven:3-eclipse-temurin-21 AS build
WORKDIR /build

# Warm the dependency cache on its own layer so source-only edits don't refetch.
# Non-fatal: if go-offline can't fully resolve every plugin, `package` below still
# fetches the remainder (the CI runner has network).
COPY pom.xml .
RUN mvn -B -q dependency:go-offline || echo "go-offline incomplete; package will fetch the rest"

# Compile, test, and shade into target/emwaver-ir-service.jar.
COPY src ./src
RUN mvn -B package

# ---- runtime stage ---------------------------------------------------------
FROM eclipse-temurin:21-jre-alpine AS runtime
WORKDIR /app

# The bundled /IrpProtocols.xml resource travels inside the shaded jar.
COPY --from=build /build/target/emwaver-ir-service.jar ./app.jar

ENV PORT=8080
EXPOSE 8080

# JDK's com.sun.net.httpserver needs no extra modules on the classpath JRE.
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
