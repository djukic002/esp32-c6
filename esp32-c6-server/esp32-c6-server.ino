#include <WiFi.h>
#include <WebServer.h>
#include <ArduinoJson.h>

#include "rgb.h"
#include "sensor.h"
#include "ota.h"
#include "secrets.h"

#define FIRMWARE_VERSION "1.0.1"

constexpr int OTA_PROTOCOL = 2;
WebServer server(80);

void setup() {

  Serial.begin(115200);

  initRgb();

  Serial.println();
  Serial.println("Initializing BME280...");

  if (!initSensor()) {

    Serial.println("Sensor initialization failed!");

  }

  Serial.println();
  Serial.println("Connecting to Wi-Fi...");

  WiFi.begin(WIFI_SSID,
  WIFI_PASSWORD);

  while (WiFi.status() != WL_CONNECTED) {

    delay(500);

    Serial.print(".");
  }

  Serial.println();
  Serial.println("Wi-Fi connected!");

  Serial.print("IP address: ");
  Serial.println(WiFi.localIP());
  initOtaState();

  // RGB endpoints

  server.on("/", handleRoot);
  
  server.on(
    "/api/color",
    HTTP_POST,
    handleColor
  );

  // Sensor endpoint

  server.on(
    "/api/sensor",
    HTTP_GET,
    handleSensor
  );

  // Device status

  server.on(
    "/api/status",
    HTTP_GET,
    handleStatus
  );

  server.on(
    "/api/update",
    HTTP_POST,
    handleUpdate
  );

  server.begin();

  Serial.println("HTTP server started");
}

void loop() {

  server.handleClient();
}

void handleRoot() {

  server.send(
    200,
    "text/plain",
    "ESP32 RGB Controller"
  );
}

void handleSensor() {

  JsonDocument response;

  response["temperature"] = getTemperature();
  response["humidity"] = getHumidity();
  response["pressure"] = getPressure();

  String responseBody;

  serializeJson(
    response,
    responseBody
  );

  server.send(
    200,
    "application/json",
    responseBody
  );
}

void handleColor() {

  if (!server.hasArg("plain")) {

    server.send(
      400,
      "application/json",
      "{\"error\":\"Missing request body\"}"
    );

    return;
  }

  String body = server.arg("plain");

  Serial.print("Received JSON: ");
  Serial.println(body);

  JsonDocument doc;

  DeserializationError error =
    deserializeJson(doc, body);

  if (error) {

    Serial.print("JSON error: ");
    Serial.println(error.c_str());

    server.send(
      400,
      "application/json",
      "{\"error\":\"Invalid JSON\"}"
    );

    return;
  }

  int r = doc["r"] | 0;
  int g = doc["g"] | 0;
  int b = doc["b"] | 0;

  Serial.print("Parsed RGB: ");
  Serial.print(r);
  Serial.print(", ");
  Serial.print(g);
  Serial.print(", ");
  Serial.println(b);

  if (r < 0 || r > 255 ||
      g < 0 || g > 255 ||
      b < 0 || b > 255) {

    server.send(
      400,
      "application/json",
      "{\"error\":\"RGB values must be between 0 and 255\"}"
    );

    return;
  }

  setColor(r, g, b);

  JsonDocument response;

  response["status"] = "success";
  response["r"] = r;
  response["g"] = g;
  response["b"] = b;

  String responseBody;

  serializeJson(
    response,
    responseBody
  );

  server.send(
    200,
    "application/json",
    responseBody
  );
}

void handleStatus() {

  JsonDocument response;

  response["device"] = "esp32-c6";
  response["ip"] = WiFi.localIP().toString();
  response["uptime"] = millis() / 1000;
  response["wifiSignal"] = WiFi.RSSI();
  response["firmwareVersion"] = FIRMWARE_VERSION;
  response["otaProtocol"] = OTA_PROTOCOL;
  addOtaStatus(response, FIRMWARE_VERSION);

  JsonObject color =
    response["color"].to<JsonObject>();

  color["r"] = currentR;
  color["g"] = currentG;
  color["b"] = currentB;

  JsonObject sensor =
    response["sensor"].to<JsonObject>();

  sensor["temperature"] = getTemperature();
  sensor["humidity"] = getHumidity();
  sensor["pressure"] = getPressure();

  String responseBody;

  serializeJson(
    response,
    responseBody
  );

  server.send(
    200,
    "application/json",
    responseBody
  );
}

bool validOtaUrl(const String& url) {
  if (!url.startsWith("http://") || url.length() > 384) {
    return false;
  }
  const int pathStart = url.indexOf('/', 7);
  if (pathStart <= 7) {
    return false;
  }
  for (int i = 7; i < pathStart; i++) {
    const char c = url[i];
    if (!isalnum(static_cast<unsigned char>(c)) && c != '.' && c != '-' &&
        c != ':' && c != '[' && c != ']') {
      return false;
    }
  }
  const String prefix = "/api/firmware/releases/";
  const String suffix = "/download";
  if (!url.substring(pathStart).startsWith(prefix) || !url.endsWith(suffix)) {
    return false;
  }
  const size_t idStart = pathStart + prefix.length();
  const size_t idEnd = url.length() - suffix.length();
  if (idStart >= idEnd || url[idStart] < '1' || url[idStart] > '9') {
    return false;
  }
  for (size_t i = idStart; i < idEnd; i++) {
    if (url[i] < '0' || url[i] > '9') {
      return false;
    }
  }
  return true;
}

int hexDigit(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

bool readOtaParameters(const JsonDocument& body, FirmwareUpdate& request) {
  request.url = body["url"] | "";
  request.version = body["version"] | "";
  const JsonString digest = body["sha256"].as<JsonString>();
  if (!body["sizeBytes"].is<uint32_t>() || !validOtaUrl(request.url) ||
      body["url"].as<JsonString>().size() != request.url.length() ||
      body["version"].as<JsonString>().size() != request.version.length() ||
      request.version.isEmpty() || request.version.length() > 128 ||
      digest.size() != 64) {
    return false;
  }
  for (size_t i = 0; i < request.version.length(); i++) {
    const char c = request.version[i];
    if (!isalnum(static_cast<unsigned char>(c)) && c != '.' && c != '-' && c != '+') {
      return false;
    }
  }
  request.sizeBytes = body["sizeBytes"].as<uint32_t>();
  if (request.sizeBytes == 0) {
    return false;
  }
  for (size_t i = 0; i < sizeof(request.sha256); i++) {
    const int high = hexDigit(digest.c_str()[2 * i]);
    const int low = hexDigit(digest.c_str()[2 * i + 1]);
    if (high < 0 || low < 0) {
      return false;
    }
    request.sha256[i] = (high << 4) | low;
  }
  return true;
}

void sendOtaResponse(int code, uint32_t attemptId, const char* status) {
  JsonDocument response;
  response["otaProtocol"] = OTA_PROTOCOL;
  response["attemptId"] = attemptId;
  response["status"] = status;
  String json;
  serializeJson(response, json);
  server.send(code, "application/json", json);
}

void handleUpdate() {
  const String payload = server.arg("plain");
  JsonDocument body;
  if (payload.isEmpty() || payload.length() > 1024 || deserializeJson(body, payload) ||
      !body["attemptId"].is<uint32_t>() || body["attemptId"].as<uint32_t>() == 0) {
    sendOtaResponse(400, 0, "rejected");
    return;
  }
  const uint32_t attemptId = body["attemptId"].as<uint32_t>();
  FirmwareUpdate request;
  if (body.size() != 6 || !readOtaParameters(body, request)) {
    sendOtaResponse(400, attemptId, "rejected");
    return;
  }
  const JsonString previousBootId = body["previousBootId"].as<JsonString>();
  if (previousBootId.size() != 32 || strcmp(previousBootId.c_str(), otaBootId()) != 0) {
    sendOtaResponse(409, attemptId, "rejected");
    return;
  }
  if (!firmwareFitsOtaPartition(request.sizeBytes)) {
    sendOtaResponse(413, attemptId, "rejected");
    return;
  }
  if (!rememberFirmwareAttempt(attemptId, request)) {
    sendOtaResponse(503, attemptId, "rejected");
    return;
  }

  sendOtaResponse(202, attemptId, "accepted");
  if (updateFirmware(request)) {
    Serial.println("[OTA] Image verified and activated. Restarting");
    delay(100);
    ESP.restart();
  }
}
