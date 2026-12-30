using System;

class Stub {
  static int Main(string[] args) {
    foreach (var a in args) {
      if (a == "--version" || a == "-v") {
        Console.WriteLine("0.0.0-standin");
        return 0;
      }
    }
    return 0;
  }
}
