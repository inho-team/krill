cmake_minimum_required(VERSION 3.14)
project(rust_lib_krill LANGUAGES CXX)

include("../cargokit/cmake/cargokit.cmake")
# Anchor the workspace path at the runner, outside Flutter's plugin symlink.
apply_cargokit(rust_lib_krill "${CMAKE_SOURCE_DIR}/../../crates/krill-bridge" krill_bridge "")
set(rust_lib_krill_bundled_libraries "${rust_lib_krill_cargokit_lib}" PARENT_SCOPE)
