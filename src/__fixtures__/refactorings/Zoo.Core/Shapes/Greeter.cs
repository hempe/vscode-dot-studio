namespace Zoo.Shapes;

public abstract class Greeter
{
    public abstract string Name();

    public string Hello() => "Hi " + Name();
}

public class EnglishGreeter : Greeter
{
    public override string Name() => "Ann";
}
