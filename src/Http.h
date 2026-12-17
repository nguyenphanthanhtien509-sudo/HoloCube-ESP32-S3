#pragma once

#include "HttpAdmission.h"
#include "Multipart.h"
#include "Network.h"
#include "Playback.h"

namespace holo {
class Http {
 public:
  Http(Library& library, Playback& playback, Network& network, std::mutex& networkMutex)
      : library_(library), playback_(playback), network_(network), networkMutex_(networkMutex) {}
  void mountWeb();
  bool start();
  bool stop();
  void abortActiveSocket();
  bool running() const { return server_ != nullptr; }
  bool ready() const { return ready_; }
  void accept(bool enabled) { admission_.accept(enabled); }
  bool idle() const { return admission_.idle(); }

 private:
  static esp_err_t dispatch(httpd_req_t* request);
  static esp_err_t protocolError(httpd_req_t* request, httpd_err_code_t code);
  esp_err_t route(httpd_req_t* request);
  esp_err_t staticFile(httpd_req_t* request, const String& path);
  esp_err_t info(httpd_req_t* request);
  esp_err_t storage(httpd_req_t* request);
  esp_err_t status(httpd_req_t* request);
  esp_err_t display(httpd_req_t* request, const String& path, const cJSON* body);
  esp_err_t media(httpd_req_t* request, const String& path);
  esp_err_t upload(httpd_req_t* request, const String& existing);
  esp_err_t playlists(httpd_req_t* request, const String& path);
  esp_err_t network(httpd_req_t* request, const String& path);

  Library& library_;
  Playback& playback_;
  Network& network_;
  std::mutex& networkMutex_;
  fs::LittleFSFS web_;
  bool webReady_ = false;
  size_t webFsTotal_ = 0;
  size_t webFsUsed_ = 0;
  std::mutex socketMutex_;
  int activeSocket_ = -1;
  httpd_handle_t server_ = nullptr;
  bool ready_ = false;
  HttpAdmission admission_;
};
}
