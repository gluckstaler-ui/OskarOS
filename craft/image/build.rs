// The craft-libs rev craft-develop was built from, as Cargo.lock has it: `version()` reports it, and a
// Camera Raw save records it in the session's lineage.
fn main() {
    println!("cargo:rerun-if-changed=Cargo.lock");
    let lock = std::fs::read_to_string("Cargo.lock").expect("craft/image/Cargo.lock");
    let rev = lock
        .split("[[package]]")
        .find(|p| p.contains("name = \"craft-develop\"\n"))
        .and_then(|p| p.split("craft-libs?rev=").nth(1))
        .map(|r| r[..7].to_string())
        .expect("craft-develop from craft-libs in Cargo.lock");
    println!("cargo:rustc-env=CRAFT_LIBS_REV={rev}");
}
