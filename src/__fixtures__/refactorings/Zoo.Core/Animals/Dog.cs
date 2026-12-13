namespace Zoo.Animals;

public class Dog : Animal, IPet, ITagged
{
    private int _barks;

    public void Bark() => _barks++;

    public int Barks => _barks;

    public void Fetch() { }
}
