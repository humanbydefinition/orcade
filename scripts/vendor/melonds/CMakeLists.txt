add_executable(melonds orcade.cpp WasmPlatform.cpp WasmPlatformUtil.cpp)
target_compile_features(melonds PRIVATE cxx_std_20)
target_include_directories(melonds PRIVATE ../..)
target_link_libraries(melonds PRIVATE core)
target_link_options(melonds PRIVATE
  --no-entry
  -sEXPORT_ES6
  -sENVIRONMENT=worker
  -sDYNAMIC_EXECUTION=0
  -sALLOW_MEMORY_GROWTH
  -sINITIAL_MEMORY=67108864
  -sEXPORTED_FUNCTIONS=_malloc,_free
  -sEXPORTED_RUNTIME_METHODS=HEAPU8
)
