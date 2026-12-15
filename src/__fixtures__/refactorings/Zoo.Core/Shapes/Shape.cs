namespace Zoo.Shapes;

public abstract class Shape
{
    public abstract double Area();
}

public class Square : Shape
{
    public override double Area() => 1;
}
