namespace FsOrder

/// Defined first: the files below use it (F# compiles the files in the order of the project file)
type Shape =
    | Circle of radius: float
    | Square of side: float
